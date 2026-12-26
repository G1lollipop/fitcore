'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { DietLogEditDialog } from './diet-log-edit-dialog';
import { PhotoMealPage } from '@/components/dashboard/meal-page';
import { ToastAction } from '@/components/ui/toast';
import { useToast } from '@/hooks/use-toast';
import { useT } from '@/lib/i18n/provider';
import { tError } from '@/lib/i18n';
import { parseFoodFromPhoto, type ParsedMealPhoto } from '@/app/actions/parseFoodFromPhoto';
import { saveDietLog } from '@/app/actions/saveDietLog';
import { updateDietLog } from '@/app/actions/updateDietLog';
import { deleteDietLog } from '@/app/actions/logFood';
import { useCoach } from '@/components/ai-chat/coach-context';
import { useMealPhoto, type NoteSource } from './meal-photo-context';
import type { DietLogItem } from '@/app/actions/types';
import { elapsedLoggingMs, trackLoggingEvent } from '@/lib/analytics/logging-events';
import { ActionError, isDemoLimit } from '@/lib/errors';
import { formatClock, formatDayLabel, getTodayDate, toLocalDateStr } from '@/lib/utils/date';
import { pageIsFree } from '@/lib/utils/page-free';
import { withoutNote } from '@/lib/utils/photo-note';
import { isUnanswered, settle } from '@/lib/utils/settle';
import { meanToSave } from '@/lib/utils/unsaved-meals';
import type { MealPart } from '@/lib/metrics/meal-parts';
import { asStoredMeal } from '@/lib/metrics/stored-meal';

/** The entry and its foods are stored; the other parse-only fields (confidence…) are for the UI. */
function toDietLogItem(parsed: ParsedMealPhoto, loggedAt: string): DietLogItem {
  return {
    id: parsed.id,
    food_name: parsed.food_name,
    calories: parsed.calories,
    protein: parsed.protein,
    carbs: parsed.carbs,
    fat: parsed.fat,
    logged_at: loggedAt,
    meal: asStoredMeal(parsed.food_name, parsed.parts, [], 1),
  };
}

/** What the meal page shows about a photo. */
export type PhotoResult = {
  /** Object URL of the photo. Whoever receives the result revokes it. Photos are not kept. */
  previewUrl?: string;
  /** What was sent to the AI, to have it read again. */
  sent?: Blob;
  caption: string;
  /** Puts the note back in the log bar, unless something else is there by now. */
  putNoteBack?: NoteSource['putBack'];
  /** The meal's name as the AI gave it. */
  foodName: string;
  parts: MealPart[];
  fromLabel: boolean;
  notes?: string;
};

type Props = {
  userId: string;
  /**
   * A meal was saved. `photo` comes with one the user has not checked yet, to be
   * shown for checking, but not over the coach or Record (`inSight`). Answer true if
   * it is on screen; otherwise a message here confirms the save.
   */
  onSaved?: (log: DietLogItem, photo?: PhotoResult, inSight?: boolean) => boolean;
  /** Opens the page of a meal that was saved without it. */
  onOpen?: (id: string) => void;
  /** Today is on screen, and shows the photos on their way. */
  onToday?: boolean;
};

/**
 * Confidence floor for saving straight away, to be checked afterwards. Below
 * it, or with numbers that are not believable, the user must confirm before
 * anything is written.
 */
const HIGH_CONFIDENCE_THRESHOLD = 0.75;

/** Failures that the same photo would only run into again. */
const NOT_RETRYABLE: ReadonlySet<string> = new Set([
  ActionError.UNAUTHORIZED,
  ActionError.DEMO_LIMIT_REACHED,
  ActionError.DEMO_DAILY_LIMIT,
  ActionError.PHOTO_UNUSABLE,
  ActionError.PHOTO_TOO_LARGE,
]);

/** A meal the user has to look at before it is stored. */
type Review = {
  /** False while it waits on Today until the user has time for it. */
  open: boolean;
  parsed: ParsedMealPhoto;
  /** The meal with what the user has changed so far. */
  log: DietLogItem;
  photo: Photo;
  startedAt: number;
  reviewOpenedAt: number;
  saving?: boolean;
  error?: string;
};

/** A photo on its way to the AI. Retry sends the same one again. */
type Photo = {
  file: File;
  /** Object URL. Revoked when the photo is dropped; a stored meal keeps it. */
  previewUrl: string;
  /** When it was picked: its meal belongs to that time, also if it is saved much later. */
  takenAt: string;
  note: string;
  source?: NoteSource;
  compressed?: Blob;
  /** A save got no answer, so the meal may be stored already. */
  unanswered?: boolean;
};

const dayOf = (instant: string) => toLocalDateStr(new Date(instant));

/** Stores the meal on the day of its photo, also when that is over by now. */
async function store(row: DietLogItem, photo: Photo) {
  const day = dayOf(photo.takenAt);
  const when: [string, string] | [] =
    day === getTodayDate() ? [] : [day, formatClock(photo.takenAt)];
  const result = await settle(saveDietLog(row, ...when));
  // Refused after a lost answer: the first try was stored, and something was changed since.
  if (photo.unanswered && !result.success && result.error === ActionError.DB_INSERT_FAILED) {
    const updated = await settle(updateDietLog(row.id, row));
    if (updated.success) return { success: true, data: row };
  }
  if (isUnanswered(result)) photo.unanswered = true;
  return result;
}

async function compressImage(
  file: File,
  maxDim = 1280,
  quality = 0.85
): Promise<Blob> {
  const bitmap = await createImageBitmap(file);
  const ratio = Math.min(1, maxDim / Math.max(bitmap.width, bitmap.height));
  const w = Math.round(bitmap.width * ratio);
  const h = Math.round(bitmap.height * ratio);
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Canvas unavailable');
  ctx.drawImage(bitmap, 0, 0, w, h);
  return await new Promise<Blob>((resolve, reject) => {
    canvas.toBlob(
      (b) => (b ? resolve(b) : reject(new Error('Image compression failed'))),
      'image/jpeg',
      quality
    );
  });
}

/**
 * Meal-photo upload:
 *
 *   camera button (home Quick Log bar) → file picker
 *     ↓ (immediate, no dialog; text in the log bar goes along as a note)
 *   a row on Today with the photo, up until there is an answer
 *   ┌─ sure of believable numbers → saved, and its meal page opens to be checked
 *   ├─ otherwise → the same page, but nothing is saved before its Save
 *   └─ failure → the row offers Retry, which reuses the photo (or, if it was read, only saves again)
 */
export function MealPhotoUpload({ onSaved, onOpen, onToday = true }: Props) {
  const t = useT();
  const { registerOpener, setNoteInUse, setInProgress, barRef } = useMealPhoto();
  const { isOpen: coachOpen } = useCoach();
  // Each has a page; they come up one after the other (`useMealTurn`).
  const [reviews, setReviews] = useState<Review[]>([]);
  /** The one whose name and numbers are being typed. */
  const [typing, setTyping] = useState<string | null>(null);
  const typed = reviews.find((review) => review.log.id === typing);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const noteSource = useRef<NoteSource | undefined>(undefined);
  const { toast } = useToast();
  const failedPhotos = useRef(new Set<Photo>());
  // An answer arrives seconds after the photo was sent; what the page shows may
  // have changed by then.
  const page = useRef({ onSaved, onOpen, inSight: true });
  useEffect(() => {
    page.current = { onSaved, onOpen, inSight: onToday && !coachOpen };
  }, [onSaved, onOpen, onToday, coachOpen]);

  /** Whether the page of this photo may open by itself now. */
  const mayOpen = useCallback(
    (photo: Photo) => {
      const bar = barRef.current;
      const text = bar?.value ?? '';
      // Its own note stays in the log bar until the meal is saved.
      const writing =
        !!(withoutNote(text, photo.note) ?? text).trim() ||
        (!!bar && document.activeElement === bar);
      return page.current.inSight && pageIsFree(writing);
    },
    [barRef]
  );

  // Until it is saved, an unsure meal is only here. Browsers ask before they leave.
  const unsaved = reviews.length > 0;
  useEffect(() => {
    if (!unsaved) return;
    const ask = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener('beforeunload', ask);
    const forget = meanToSave();
    return () => {
      window.removeEventListener('beforeunload', ask);
      forget();
    };
  }, [unsaved]);

  /** Says it in a message, with a way to the page: the user is busy with something else. */
  const sayQuietly = useCallback(
    (title: string, description: string, name: string, open?: () => void) =>
      toast({
        title,
        description,
        action: open && (
          <ToastAction altText={t.logForm.photo.check.openAria(name)} onClick={open}>
            {t.logForm.photo.check.open}
          </ToastAction>
        ),
      }),
    [toast, t]
  );

  const changeReview = useCallback((id: string, change: Partial<Review>) => {
    setReviews((prev) =>
      prev.map((review) => (review.log.id === id ? { ...review, ...change } : review))
    );
  }, []);

  /** Forget a photo that became no entry. */
  const drop = useCallback(
    (photo: Photo) => {
      failedPhotos.current.delete(photo);
      setInProgress(photo, null);
      URL.revokeObjectURL(photo.previewUrl);
    },
    [setInProgress]
  );

  /** A failure stays on Today until the user retries, removes it or picks another photo. */
  const showFailure = useCallback(
    (photo: Photo, title: string, error: string | undefined, retry?: () => void) => {
      const reason = tError(t, error);
      failedPhotos.current.add(photo);
      setNoteInUse(photo, null);
      setInProgress(photo, {
        previewUrl: photo.previewUrl,
        note: photo.note,
        failed: {
          title,
          reason,
          demoOver: isDemoLimit(error),
          retry:
            retry &&
            (() => {
              failedPhotos.current.delete(photo);
              retry();
            }),
          dismiss: () => drop(photo),
        },
      });
      if (!page.current.inSight) {
        toast({
          variant: 'destructive',
          title,
          description: `${reason ?? ''} ${t.logForm.photo.waitsOnToday}`.trim(),
        });
      }
    },
    [drop, setInProgress, setNoteInUse, toast, t]
  );

  const showReading = useCallback(
    (photo: Photo) => {
      setNoteInUse(photo, photo.note);
      setInProgress(photo, { previewUrl: photo.previewUrl, note: photo.note });
    },
    [setInProgress, setNoteInUse]
  );

  /** The meal is stored: show it, and free the log bar of the note it was sent with. */
  const finish = useCallback(
    (log: DietLogItem, photo: Photo, result?: PhotoResult) => {
      const free = mayOpen(photo);
      if (photo.note) photo.source?.onUsed();
      setNoteInUse(photo, null);
      setInProgress(photo, null);
      const day = dayOf(log.logged_at);
      // Today does not have it, so there is no page of it to open either.
      const past = day !== getTodayDate();
      if (page.current.onSaved?.(log, past ? undefined : result, free)) return;
      if (past) drop(photo);
      sayQuietly(
        t.logForm.photo.logged,
        t.logForm.photo.loggedDesc(
          log.food_name,
          log.calories,
          past ? formatDayLabel(day, t.common.locale) : undefined
        ),
        log.food_name,
        result && !past && page.current.onOpen
          ? () => page.current.onOpen?.(log.id)
          : undefined
      );
    },
    [drop, mayOpen, setInProgress, setNoteInUse, sayQuietly, t]
  );

  /** Save a confident result, then hand it over to be checked. */
  const saveParsed = useCallback(
    async function save(
      parsed: ParsedMealPhoto,
      photo: Photo,
      startedAt: number
    ) {
      showReading(photo);
      const fail = (error: string | undefined) => {
        trackLoggingEvent('FitCore Logging Failed', {
          source: 'photo',
          entry_point: 'meal_photo',
          failure_reason: 'save_failed',
          elapsed_ms: elapsedLoggingMs(startedAt),
        });
        // The photo has been read: Retry saves that result under the same id.
        showFailure(photo, t.logForm.photo.saveFailed, error, () => {
          trackLoggingEvent('FitCore Logging Attempt', { source: 'photo', entry_point: 'meal_photo' });
          void save(parsed, photo, performance.now());
        });
      };

      const result = await store(toDietLogItem(parsed, photo.takenAt), photo);
      if (!result.success || !result.data) {
        fail(result.error);
        return;
      }
      const saved = result.data;

      trackLoggingEvent('FitCore Logging Completed', {
        source: 'photo',
        entry_point: 'meal_photo',
        confidence_band: 'high',
        elapsed_ms: elapsedLoggingMs(startedAt),
        item_count: 1,
      });
      finish(saved, photo, {
        previewUrl: photo.previewUrl,
        sent: photo.compressed,
        caption: photo.note,
        putNoteBack: photo.source?.putBack,
        foodName: saved.food_name,
        parts: parsed.parts,
        fromLabel: parsed.fromLabel,
        notes: parsed.notes,
      });
    },
    [finish, showReading, showFailure, t]
  );

  /** Background pipeline: read the photo, then save the result or have the user review it. */
  const processPhoto = useCallback(
    async function run(sent: Photo) {
      const startedAt = performance.now();
      showReading(sent);
      trackLoggingEvent('FitCore Logging Attempt', {
        source: 'photo',
        entry_point: 'meal_photo',
      });
      const fail = (reason: 'parse_failed' | 'processing_failed') =>
        trackLoggingEvent('FitCore Logging Failed', {
          source: 'photo',
          entry_point: 'meal_photo',
          failure_reason: reason,
          elapsed_ms: elapsedLoggingMs(startedAt),
        });
      const retry = () => void run(sent);

      try {
        sent.compressed ??= await compressImage(sent.file);
      } catch (err) {
        console.error('[MealPhotoUpload] could not open the photo:', err);
        fail('processing_failed');
        showFailure(sent, t.logForm.photo.processFailed, ActionError.PHOTO_UNUSABLE);
        return;
      }
      const fd = new FormData();
      fd.append('photo', sent.compressed, 'meal.jpg');
      if (sent.note) fd.append('caption', sent.note);
      const result = await settle(parseFoodFromPhoto(fd));
      if (!result.success || !result.data) {
        fail(isUnanswered(result) ? 'processing_failed' : 'parse_failed');
        showFailure(
          sent,
          t.logForm.photo.recognizeFailed,
          result.error,
          NOT_RETRYABLE.has(result.error ?? '') ? undefined : retry
        );
        return;
      }
      const parsed = result.data;

      const sure = parsed.confidence >= HIGH_CONFIDENCE_THRESHOLD;
      if (sure && parsed.problems.length === 0) {
        await saveParsed(parsed, sent, startedAt);
        return;
      }
      trackLoggingEvent('FitCore Logging Review Required', {
        source: 'photo',
        entry_point: 'meal_photo',
        confidence_band: sure ? 'high' : 'low',
        elapsed_ms: elapsedLoggingMs(startedAt),
      });
      const open = mayOpen(sent);
      const { id, food_name: name } = parsed;
      const check = () => {
        setInProgress(sent, null);
        changeReview(id, { open: true });
      };
      setInProgress(
        sent,
        open ? null : { previewUrl: sent.previewUrl, note: sent.note, unsure: { name, check } }
      );
      if (!open) sayQuietly(t.logForm.photo.notSaved, name, name, check);
      const review: Review = {
        open,
        parsed,
        log: toDietLogItem(parsed, sent.takenAt),
        photo: sent,
        startedAt,
        reviewOpenedAt: performance.now(),
      };
      setReviews((prev) => [...prev, review]);
    },
    [showReading, showFailure, saveParsed, setInProgress, mayOpen, sayQuietly, changeReview, t]
  );

  const onFileSelected = useCallback(
    (e: React.ChangeEvent<HTMLInputElement>) => {
      const file = e.target.files?.[0];
      // Reset so picking the same file twice still fires onChange.
      if (fileInputRef.current) fileInputRef.current.value = '';
      if (!file) return;
      for (const failed of failedPhotos.current) drop(failed);
      const source = noteSource.current;
      void processPhoto({
        file,
        previewUrl: URL.createObjectURL(file),
        takenAt: new Date().toISOString(),
        note: source?.note ?? '',
        source,
      });
    },
    [drop, processPhoto]
  );

  // Expose the picker so the home Quick Log bar's camera button can open it.
  useEffect(() => {
    registerOpener((note) => {
      noteSource.current = note;
      fileInputRef.current?.click();
    });
    return () => registerOpener(null);
  }, [registerOpener]);

  const closeReview = ({ log, photo }: Review) => {
    setNoteInUse(photo, null);
    setReviews((prev) => prev.filter((review) => review.log.id !== log.id));
  };

  const discard = (review: Review) => {
    trackLoggingEvent('FitCore Logging Review Cancelled', {
      source: 'photo',
      entry_point: 'meal_photo_review',
      review_type: 'confirmation',
    });
    closeReview(review);
    drop(review.photo);
    // A save whose answer was lost may have stored it.
    if (review.photo.unanswered) void settle(deleteDietLog(review.log.id));
  };

  /** Meals being saved. The button is disabled only once the page is drawn again. */
  const savesUnderway = useRef(new Set<string>());
  const onSave = async (review: Review) => {
    const { parsed, photo, startedAt } = review;
    if (savesUnderway.current.has(review.log.id)) return;
    savesUnderway.current.add(review.log.id);
    const next = review.log;
    changeReview(next.id, { saving: true, error: undefined });

    const result = await store(next, photo);
    savesUnderway.current.delete(next.id);
    if (!result.success) {
      trackLoggingEvent('FitCore Logging Failed', {
        source: 'photo',
        entry_point: 'meal_photo_review',
        failure_reason: 'save_failed',
        review_type: 'confirmation',
        elapsed_ms: elapsedLoggingMs(startedAt),
      });
      changeReview(next.id, {
        saving: false,
        error:
          result.error === ActionError.DB_INSERT_FAILED
            ? tError(t, result.error)
            : `${t.logForm.photo.saveFailed}. ${tError(t, result.error)}`,
      });
      return;
    }
    const changedFieldCount = (
      ['food_name', 'calories', 'protein', 'carbs', 'fat'] as const
    ).filter((field) => next[field] !== parsed[field]).length;
    if (changedFieldCount > 0) {
      trackLoggingEvent('FitCore Logging Correction', {
        source: 'photo',
        entry_point: 'meal_photo_review',
        log_type: 'food',
        changed_field_count: changedFieldCount,
        elapsed_ms: elapsedLoggingMs(review.reviewOpenedAt),
      });
    }
    trackLoggingEvent('FitCore Logging Completed', {
      source: 'photo',
      entry_point: 'meal_photo_review',
      confidence_band: parsed.confidence >= HIGH_CONFIDENCE_THRESHOLD ? 'high' : 'low',
      elapsed_ms: elapsedLoggingMs(startedAt),
      item_count: 1,
    });
    closeReview(review);
    finish(('data' in result && result.data) || next, photo);
    drop(photo);
  };

  return (
    <>
      {/* Picker is opened by the home Quick Log bar via MealPhotoProvider. */}
      <input
        ref={fileInputRef}
        type="file"
        accept="image/*"
        onChange={onFileSelected}
        className="hidden"
      />

      {reviews.map((review) => {
        const { parsed, log, photo, saving = false, error } = review;
        return (
          <PhotoMealPage
            key={parsed.id}
            open={review.open}
            photo={{
              previewUrl: photo.previewUrl,
              sent: photo.compressed,
              caption: photo.note,
              foodName: parsed.food_name,
              parts: parsed.parts,
              fromLabel: parsed.fromLabel,
              notes: parsed.notes,
            }}
            log={log}
            marked
            onClose={() => discard(review)}
            onDone={() => void onSave(review)}
            onEditNumbers={() => setTyping(log.id)}
            // Still a draft, however sure the AI is now: the user is looking at it.
            onReread={(next) => changeReview(log.id, { parsed: { ...next, id: parsed.id } })}
            draft={{
              reason: parsed.problems.length
                ? t.logForm.photo.check.reason(parsed.problems)
                : parsed.confidence < HIGH_CONFIDENCE_THRESHOLD
                  ? t.dashboard.mealPage.unsure
                  : t.dashboard.mealPage.notStored,
              saving,
              error,
              onChange: (row) => changeReview(log.id, { log: row, error: undefined }),
            }}
          />
        );
      })}
      <DietLogEditDialog
        log={typed?.log ?? null}
        marked
        onDraft={(row) => changeReview(row.id, { log: row, error: undefined })}
        onClose={() => setTyping(null)}
      />
    </>
  );
}
