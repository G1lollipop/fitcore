'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { Loader2 } from 'lucide-react';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input'
import { NumberInput } from '@/components/ui/number-input';
import { Field } from '@/components/ui/field';
import { ToastAction } from '@/components/ui/toast';
import { useToast } from '@/hooks/use-toast';
import { useT } from '@/lib/i18n/provider';
import { tError } from '@/lib/i18n';
import { parseFoodFromPhoto, type ParsedMealPhoto } from '@/app/actions/parseFoodFromPhoto';
import { saveDietLog } from '@/app/actions/saveDietLog';
import { useMealPhoto } from './meal-photo-context';
import type { DietLogItem } from '@/app/actions/types';
import { elapsedLoggingMs, trackLoggingEvent } from '@/lib/analytics/logging-events';
import { ActionError } from '@/lib/errors';
import type { MealPart } from '@/lib/metrics/meal-parts';

/** Only the entry itself is stored; the parse-only fields (confidence, parts…) are for the UI. */
function toDietLogItem(parsed: ParsedMealPhoto, loggedAt: string): DietLogItem {
  return {
    id: parsed.id,
    food_name: parsed.food_name,
    calories: parsed.calories,
    protein: parsed.protein,
    carbs: parsed.carbs,
    fat: parsed.fat,
    logged_at: loggedAt,
  };
}

/** What the result panel shows about a photo that was saved without asking first. */
export type PhotoResult = {
  /** Object URL of the photo. Whoever receives the result revokes it. */
  previewUrl: string;
  caption: string;
  /** The entry's name when it was saved. */
  foodName: string;
  parts: MealPart[];
  fromLabel: boolean;
  notes?: string;
};

type Props = {
  userId: string;
  /**
   * A meal was saved. `photo` comes with one the user has not checked yet, to be
   * shown for checking. Answer true if it is on screen; otherwise a message here
   * confirms the save.
   */
  onSaved?: (log: DietLogItem, photo?: PhotoResult) => boolean;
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
]);

type EditedFields = Pick<ParsedMealPhoto, 'food_name' | 'calories' | 'protein' | 'carbs' | 'fat'>;

type Review = {
  parsed: ParsedMealPhoto;
  edited: EditedFields;
  previewUrl: string;
  startedAt: number;
  reviewOpenedAt: number;
};

/** A photo on its way to the AI. Retry sends the same one again. */
type Photo = { file: File; caption: string; compressed?: Blob };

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
 *     ↓
 *   the photo with an optional caption → "Log photo"
 *     ↓ (the dialog closes; the rest runs in the background)
 *   "Recognizing…" toast, up until there is an answer
 *   ┌─ sure of believable numbers → saved, and shown on Today to be checked like a typed line
 *   ├─ otherwise → the review dialog opens; nothing is saved before it is confirmed
 *   └─ failure → toast w/ "Retry", which reuses the photo (or, if it was read, only saves again)
 */
export function MealPhotoUpload({ onSaved }: Props) {
  const t = useT();
  const { registerOpener } = useMealPhoto();
  /** Picked, but not sent yet. */
  const [picked, setPicked] = useState<{ file: File; previewUrl: string } | null>(null);
  const [caption, setCaption] = useState('');
  // Unsure results wait their turn: a second photo must not replace the first.
  const [reviews, setReviews] = useState<Review[]>([]);
  const editing = reviews[0] ?? null;
  const edited = editing?.edited ?? null;
  const [saving, setSaving] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const sendRef = useRef<HTMLButtonElement>(null);
  const { toast } = useToast();
  const lastFailure = useRef<{ dismiss: () => void } | null>(null);
  // An answer arrives seconds after the photo was sent; what the page shows may
  // have changed by then.
  const onSavedRef = useRef(onSaved);
  useEffect(() => {
    onSavedRef.current = onSaved;
  }, [onSaved]);

  const openReview = useCallback(
    (parsed: ParsedMealPhoto, previewUrl: string, startedAt: number) => {
      const { food_name, calories, protein, carbs, fat } = parsed;
      const review: Review = {
        parsed,
        edited: { food_name, calories, protein, carbs, fat },
        previewUrl,
        startedAt,
        reviewOpenedAt: performance.now(),
      };
      setReviews((prev) => [...prev, review]);
    },
    []
  );

  const closeReview = useCallback((reason: 'cancelled' | 'saved' = 'cancelled') => {
    if (editing) {
      URL.revokeObjectURL(editing.previewUrl);
      if (reason === 'cancelled') {
        trackLoggingEvent('FitCore Logging Review Cancelled', {
          source: 'photo',
          entry_point: 'meal_photo_review',
          review_type: 'confirmation',
        });
      }
    }
    setReviews(([, next, ...rest]) =>
      next ? [{ ...next, reviewOpenedAt: performance.now() }, ...rest] : []
    );
    setSaving(false);
  }, [editing]);

  /** A failure that can be retried stays up until the user retries, closes it or picks another photo. */
  const showFailure = useCallback(
    (title: string, description: string | undefined, retry?: () => void) => {
      lastFailure.current = toast({
        title,
        description,
        variant: 'destructive',
        duration: retry ? Infinity : undefined,
        action: retry && (
          <ToastAction altText={t.logForm.photo.retryAlt} onClick={retry}>
            {t.logForm.photo.retry}
          </ToastAction>
        ),
      });
    },
    [toast, t]
  );

  const confirmSaved = useCallback(
    (log: DietLogItem) =>
      void toast({
        title: t.logForm.photo.logged,
        description: t.logForm.photo.loggedDesc(log.food_name, log.calories),
      }),
    [toast, t]
  );

  /** Save a confident result, then hand it over to be checked. Takes over the preview URL. */
  const saveParsed = useCallback(
    async function save(
      parsed: ParsedMealPhoto,
      previewUrl: string,
      caption: string,
      startedAt: number
    ) {
      const fail = (description: string | undefined) => {
        trackLoggingEvent('FitCore Logging Failed', {
          source: 'photo',
          entry_point: 'meal_photo',
          failure_reason: 'save_failed',
          elapsed_ms: elapsedLoggingMs(startedAt),
        });
        // The photo has been read: Retry saves that result under the same id.
        showFailure(t.logForm.photo.saveFailed, description, () => {
          trackLoggingEvent('FitCore Logging Attempt', { source: 'photo', entry_point: 'meal_photo' });
          void save(parsed, previewUrl, caption, performance.now());
        });
      };

      let saved: DietLogItem;
      try {
        const result = await saveDietLog(toDietLogItem(parsed, new Date().toISOString()));
        if (!result.success || !result.data) {
          fail(tError(t, result.error));
          return;
        }
        saved = result.data;
      } catch (err) {
        console.error('[MealPhotoUpload] save failed:', err);
        fail(err instanceof Error ? err.message : undefined);
        return;
      }

      trackLoggingEvent('FitCore Logging Completed', {
        source: 'photo',
        entry_point: 'meal_photo',
        confidence_band: 'high',
        elapsed_ms: elapsedLoggingMs(startedAt),
        item_count: 1,
      });
      const photo: PhotoResult = {
        previewUrl,
        caption,
        foodName: saved.food_name,
        parts: parsed.parts,
        fromLabel: parsed.fromLabel,
        notes: parsed.notes,
      };
      if (!onSavedRef.current?.(saved, photo)) confirmSaved(saved);
    },
    [confirmSaved, showFailure, t]
  );

  /** Background pipeline: read the photo, then save the result or have the user review it. */
  const processPhoto = useCallback(
    async function run(sent: Photo) {
      const startedAt = performance.now();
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
      const loading = toast({
        title: t.logForm.photo.recognizing,
        description: t.logForm.photo.recognizingDesc,
        duration: Infinity,
      });

      let parsed: ParsedMealPhoto;
      let photo: Blob;
      try {
        photo = sent.compressed ??= await compressImage(sent.file);
        const fd = new FormData();
        fd.append('photo', photo, 'meal.jpg');
        if (sent.caption) fd.append('caption', sent.caption);
        const result = await parseFoodFromPhoto(fd);
        loading.dismiss();

        if (!result.success || !result.data) {
          fail('parse_failed');
          showFailure(
            t.logForm.photo.recognizeFailed,
            tError(t, result.error),
            NOT_RETRYABLE.has(result.error ?? '') ? undefined : retry
          );
          return;
        }
        parsed = result.data;
      } catch (err) {
        console.error('[MealPhotoUpload] processPhoto failed:', err);
        fail('processing_failed');
        loading.dismiss();
        showFailure(
          t.logForm.photo.processFailed,
          err instanceof Error ? err.message : undefined,
          retry
        );
        return;
      }

      const previewUrl = URL.createObjectURL(photo);
      const sure = parsed.confidence >= HIGH_CONFIDENCE_THRESHOLD;
      if (sure && parsed.problems.length === 0) {
        await saveParsed(parsed, previewUrl, sent.caption, startedAt);
        return;
      }
      trackLoggingEvent('FitCore Logging Review Required', {
        source: 'photo',
        entry_point: 'meal_photo',
        confidence_band: sure ? 'high' : 'low',
        elapsed_ms: elapsedLoggingMs(startedAt),
      });
      openReview(parsed, previewUrl, startedAt);
    },
    [toast, showFailure, saveParsed, openReview, t]
  );

  const onFileSelected = useCallback(
    (e: React.ChangeEvent<HTMLInputElement>) => {
      const file = e.target.files?.[0];
      // Reset so picking the same file twice still fires onChange.
      if (fileInputRef.current) fileInputRef.current.value = '';
      if (!file) return;
      setCaption('');
      setPicked({ file, previewUrl: URL.createObjectURL(file) });
    },
    []
  );

  const closePicked = () => {
    if (picked) URL.revokeObjectURL(picked.previewUrl);
    setPicked(null);
  };

  const onSend = (e: React.FormEvent) => {
    e.preventDefault();
    // React events bubble through the portal; no form on the page may see this one.
    e.stopPropagation();
    if (!picked) return;
    lastFailure.current?.dismiss();
    void processPhoto({ file: picked.file, caption: caption.trim() });
    closePicked();
  };

  // Expose the picker so the home Quick Log bar's camera button can open it.
  useEffect(() => {
    registerOpener(() => fileInputRef.current?.click());
    return () => registerOpener(null);
  }, [registerOpener]);

  const onSave = useCallback(async () => {
    if (!editing || !edited) return;
    setSaving(true);

    const changedFieldCount = (
      ['food_name', 'calories', 'protein', 'carbs', 'fat'] as const
    ).filter((field) => edited[field] !== editing.parsed[field]).length;
    const next: DietLogItem = {
      id: editing.parsed.id,
      food_name: edited.food_name,
      calories: edited.calories,
      protein: edited.protein,
      carbs: edited.carbs,
      fat: edited.fat,
      logged_at: new Date().toISOString(),
    };

    let persisted = false;
    try {
      const result = await saveDietLog(next);

      if (!result.success) {
        trackLoggingEvent('FitCore Logging Failed', {
          source: 'photo',
          entry_point: 'meal_photo_review',
          failure_reason: 'save_failed',
          review_type: 'confirmation',
          elapsed_ms: elapsedLoggingMs(editing.startedAt),
        });
        setSaving(false);
        toast({
          title: t.logForm.photo.saveFailed,
          description: tError(t, result.error),
          variant: 'destructive',
        });
        return;
      }
      persisted = true;

      if (changedFieldCount > 0) {
        trackLoggingEvent('FitCore Logging Correction', {
          source: 'photo',
          entry_point: 'meal_photo_review',
          log_type: 'food',
          changed_field_count: changedFieldCount,
          elapsed_ms: elapsedLoggingMs(editing.reviewOpenedAt),
        });
      }

      trackLoggingEvent('FitCore Logging Completed', {
        source: 'photo',
        entry_point: 'meal_photo_review',
        confidence_band: editing.parsed.confidence >= HIGH_CONFIDENCE_THRESHOLD ? 'high' : 'low',
        elapsed_ms: elapsedLoggingMs(editing.startedAt),
        item_count: 1,
      });

      const saved = result.data ?? next;
      if (!onSavedRef.current?.(saved)) confirmSaved(saved);
      closeReview('saved');
    } catch (err) {
      if (!persisted) {
        trackLoggingEvent('FitCore Logging Failed', {
          source: 'photo',
          entry_point: 'meal_photo_review',
          failure_reason: 'save_failed',
          review_type: 'confirmation',
          elapsed_ms: elapsedLoggingMs(editing.startedAt),
        });
      }
      setSaving(false);
      toast({
        title: t.logForm.photo.saveFailed,
        description: err instanceof Error ? err.message : undefined,
        variant: 'destructive',
      });
    }
  }, [editing, edited, confirmSaved, toast, closeReview, t]);

  const setField = <K extends keyof EditedFields>(key: K, value: EditedFields[K]) => {
    setReviews(([head, ...rest]) =>
      head ? [{ ...head, edited: { ...head.edited, [key]: value } }, ...rest] : []
    );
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

      <Dialog open={picked !== null} onOpenChange={(next) => !next && closePicked()}>
        <DialogContent
          className="sm:max-w-md"
          // Ready to send, and no keyboard over the photo on a phone.
          onOpenAutoFocus={(e) => {
            e.preventDefault();
            sendRef.current?.focus();
          }}
          // A stray tap must not lose a photo just taken.
          onInteractOutside={(e) => e.preventDefault()}
        >
          <DialogHeader>
            <DialogTitle>{t.logForm.photo.send.title}</DialogTitle>
            <DialogDescription>{t.logForm.photo.send.desc}</DialogDescription>
          </DialogHeader>
          {picked && (
            <form id="meal-photo-form" onSubmit={onSend} className="space-y-4">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src={picked.previewUrl}
                alt={t.logForm.photo.send.photoAlt}
                className="max-h-56 w-full rounded-lg object-cover"
              />
              <Field label={t.logForm.photo.send.caption}>
                <Input
                  value={caption}
                  onChange={(e) => setCaption(e.target.value)}
                  placeholder={t.logForm.photo.send.captionPlaceholder}
                  maxLength={200}
                  enterKeyHint="send"
                  autoComplete="off"
                />
              </Field>
            </form>
          )}
          <DialogFooter>
            <Button variant="outline" onClick={closePicked}>
              {t.logForm.photo.cancel}
            </Button>
            <Button ref={sendRef} type="submit" form="meal-photo-form">
              {t.logForm.photo.send.submit}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog
        // One at a time: a photo about to be sent goes before a result to review.
        open={editing !== null && picked === null}
        onOpenChange={(next) => {
          if (!next && !saving) closeReview();
        }}
      >
        <DialogContent
          className="sm:max-w-md"
          // It opens on its own, maybe while the user is typing the next entry:
          // do not send those keys into the food name.
          onOpenAutoFocus={(e) => {
            e.preventDefault();
            (e.currentTarget as HTMLElement).focus();
          }}
          // An unsaved meal is only dropped with Cancel, the X or Escape.
          onInteractOutside={(e) => e.preventDefault()}
        >
          <DialogHeader>
            <DialogTitle>{t.logForm.photo.confirmReviewTitle}</DialogTitle>
            <DialogDescription>
              {editing?.parsed.problems.length
                ? t.logForm.photo.check.reason(editing.parsed.problems)
                : t.logForm.photo.lowConfDesc}
            </DialogDescription>
          </DialogHeader>

          {editing && edited && (
            <div key={editing.parsed.id} className="space-y-4">
              {editing.previewUrl && (
                /* eslint-disable-next-line @next/next/no-img-element */
                <img
                  src={editing.previewUrl}
                  alt="Your meal"
                  className="max-h-48 w-full rounded-lg object-cover"
                />
              )}

              <p className="text-sm text-muted-foreground">
                {t.logForm.photo.aiConfidence(Math.round(editing.parsed.confidence * 100))}
                {editing.parsed.fromLabel && `. ${t.dashboard.photoResult.fromLabel}`}
                {editing.parsed.notes && `. ${editing.parsed.notes}`}
              </p>

              <Field label={t.logForm.photo.foodName}>
                <Input
                  value={edited.food_name}
                  onChange={(e) => setField('food_name', e.target.value)}
                  disabled={saving}
                />
              </Field>
              <div className="grid grid-cols-3 gap-3">
                <Field label={t.logForm.photo.calories} className="col-span-3">
                  <NumberInput
                    value={edited.calories}
                    onValueChange={(v) => setField('calories', v === '' ? 0 : v)}
                    disabled={saving}
                    className="h-14 text-2xl font-extrabold md:h-14 md:text-2xl"
                  />
                </Field>
                <Field label={t.logForm.photo.protein}>
                  <NumberInput
                    value={edited.protein}
                    onValueChange={(v) => setField('protein', v === '' ? 0 : v)}
                    disabled={saving}
                    className="px-2 font-bold"
                  />
                </Field>
                <Field label={t.logForm.photo.carbs}>
                  <NumberInput
                    value={edited.carbs}
                    onValueChange={(v) => setField('carbs', v === '' ? 0 : v)}
                    disabled={saving}
                    className="px-2 font-bold"
                  />
                </Field>
                <Field label={t.logForm.photo.fat}>
                  <NumberInput
                    value={edited.fat}
                    onValueChange={(v) => setField('fat', v === '' ? 0 : v)}
                    disabled={saving}
                    className="px-2 font-bold"
                  />
                </Field>
              </div>
            </div>
          )}

          <DialogFooter>
            <Button variant="outline" onClick={() => closeReview()} disabled={saving}>
              {t.logForm.photo.cancel}
            </Button>
            <Button onClick={onSave} disabled={saving}>
              {saving && <Loader2 className="animate-spin" />}
              {t.logForm.photo.saveToToday}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
