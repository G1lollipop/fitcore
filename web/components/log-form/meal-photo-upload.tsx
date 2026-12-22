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
import { updateDietLog } from '@/app/actions/updateDietLog';
import { useMealPhoto } from './meal-photo-context';
import type { DietLogItem } from '@/app/actions/types';
import { elapsedLoggingMs, trackLoggingEvent } from '@/lib/analytics/logging-events';
import { ActionError } from '@/lib/errors';

/**
 * Strips transient parse-only fields (confidence, notes) so they don't end
 * up serialized into the diet_logs JSON column. Saving and updating both
 * persist exactly the DietLogItem shape — confidence is a UI signal only.
 */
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

type Props = {
  userId: string;
  onSuccess?: () => void;
};

/**
 * Confidence floor for the auto-save fast path. Above this the entry is
 * persisted immediately and the user can optionally tap "Adjust" to edit;
 * below it the user must confirm before anything is written.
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
  /**
   * Present only when the entry was already auto-saved (high-confidence path)
   * and we are now editing it in place. Undefined means the user is reviewing
   * an unsaved low-confidence parse — save creates a new row.
   */
  savedLogId?: string;
};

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
 * Meal-photo upload with the "async parse + smart preview" flow:
 *
 *   camera button (home Quick Log bar) → file picker
 *     ↓ (immediate, no dialog)
 *   "Recognizing…" toast, up until there is an answer
 *     ↓ background parse via Gemini
 *   ┌─ confidence ≥ 0.75 → auto-save → "Logged" toast w/ "Adjust" action
 *   ├─ confidence  < 0.75 → the review dialog opens; nothing is saved before it is confirmed
 *   └─ failure → toast w/ "Retry", which reuses the photo (or, if it was read, only saves again)
 *
 * The happy path is fully background and zero-wait.
 */
export function MealPhotoUpload({ onSuccess }: Props) {
  const t = useT();
  const { registerOpener } = useMealPhoto();
  // Unsure results wait their turn: a second photo must not replace the first.
  const [reviews, setReviews] = useState<Review[]>([]);
  const editing = reviews[0] ?? null;
  const edited = editing?.edited ?? null;
  const [saving, setSaving] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const { toast } = useToast();
  const lastFailure = useRef<{ dismiss: () => void } | null>(null);

  const openReview = useCallback(
    (parsed: ParsedMealPhoto, previewUrl: string, startedAt: number, savedLogId?: string) => {
      const { food_name, calories, protein, carbs, fat } = parsed;
      const review: Review = {
        parsed,
        edited: { food_name, calories, protein, carbs, fat },
        previewUrl,
        startedAt,
        reviewOpenedAt: performance.now(),
        savedLogId,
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
          review_type: editing.savedLogId ? 'adjustment' : 'confirmation',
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

  /** Save a confident result, then offer to adjust it. Takes over the preview URL. */
  const saveParsed = useCallback(
    async function save(parsed: ParsedMealPhoto, previewUrl: string, startedAt: number) {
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
          void save(parsed, previewUrl, performance.now());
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
      onSuccess?.();
      toast({
        title: t.logForm.photo.logged,
        description: t.logForm.photo.loggedDesc(saved.food_name, saved.calories),
        action: (
          <ToastAction
            altText={t.logForm.photo.adjustAlt}
            onClick={() =>
              openReview(
                { ...parsed, ...saved, confidence: parsed.confidence, notes: parsed.notes },
                previewUrl,
                startedAt,
                saved.id
              )
            }
          >
            {t.logForm.photo.adjust}
          </ToastAction>
        ),
      });
    },
    [toast, showFailure, onSuccess, openReview, t]
  );

  /**
   * Background pipeline: read the photo, then save the result or have the user
   * review it. `compressed` is the photo as sent before, when this is a retry.
   */
  const processPhoto = useCallback(
    async function run(file: File, compressed?: Blob) {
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
      const retry = () => void run(file, compressed);
      const loading = toast({
        title: t.logForm.photo.recognizing,
        description: t.logForm.photo.recognizingDesc,
        duration: Infinity,
      });

      let parsed: ParsedMealPhoto;
      let photo: Blob;
      try {
        photo = compressed ??= await compressImage(file);
        const fd = new FormData();
        fd.append('photo', photo, 'meal.jpg');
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
      if (parsed.confidence >= HIGH_CONFIDENCE_THRESHOLD) {
        await saveParsed(parsed, previewUrl, startedAt);
        return;
      }
      trackLoggingEvent('FitCore Logging Review Required', {
        source: 'photo',
        entry_point: 'meal_photo',
        confidence_band: 'low',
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
      lastFailure.current?.dismiss();
      void processPhoto(file);
    },
    [processPhoto]
  );

  // Expose the picker so the home Quick Log bar's camera button can open it.
  useEffect(() => {
    registerOpener(() => fileInputRef.current?.click());
    return () => registerOpener(null);
  }, [registerOpener]);

  const onSave = useCallback(async () => {
    if (!editing || !edited) return;
    setSaving(true);

    const isUpdate = !!editing.savedLogId;
    const changedFieldCount = (
      ['food_name', 'calories', 'protein', 'carbs', 'fat'] as const
    ).filter((field) => edited[field] !== editing.parsed[field]).length;
    const next: DietLogItem = {
      id: editing.savedLogId ?? editing.parsed.id,
      food_name: edited.food_name,
      calories: edited.calories,
      protein: edited.protein,
      carbs: edited.carbs,
      fat: edited.fat,
      logged_at: isUpdate ? editing.parsed.logged_at : new Date().toISOString(),
    };

    let persisted = false;
    try {
      const result = isUpdate
        ? await updateDietLog(editing.savedLogId!, next)
        : await saveDietLog(next);

      if (!result.success) {
        trackLoggingEvent('FitCore Logging Failed', {
          source: 'photo',
          entry_point: 'meal_photo_review',
          failure_reason: 'save_failed',
          review_type: isUpdate ? 'adjustment' : 'confirmation',
          elapsed_ms: elapsedLoggingMs(isUpdate ? editing.reviewOpenedAt : editing.startedAt),
        });
        setSaving(false);
        toast({
          title: isUpdate ? t.logForm.photo.updateFailed : t.logForm.photo.saveFailed,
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

      if (!isUpdate) {
        trackLoggingEvent('FitCore Logging Completed', {
          source: 'photo',
          entry_point: 'meal_photo_review',
          confidence_band: 'low',
          elapsed_ms: elapsedLoggingMs(editing.startedAt),
          item_count: 1,
        });
      }

      onSuccess?.();
      toast({
        title: isUpdate ? t.logForm.photo.updated : t.logForm.photo.logged,
        description: `${next.food_name} · ${next.calories} kcal`,
      });
      closeReview('saved');
    } catch (err) {
      if (!persisted) {
        trackLoggingEvent('FitCore Logging Failed', {
          source: 'photo',
          entry_point: 'meal_photo_review',
          failure_reason: 'save_failed',
          review_type: isUpdate ? 'adjustment' : 'confirmation',
          elapsed_ms: elapsedLoggingMs(isUpdate ? editing.reviewOpenedAt : editing.startedAt),
        });
      }
      setSaving(false);
      toast({
        title: isUpdate ? t.logForm.photo.updateFailed : t.logForm.photo.saveFailed,
        description: err instanceof Error ? err.message : undefined,
        variant: 'destructive',
      });
    }
  }, [editing, edited, onSuccess, toast, closeReview, t]);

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

      <Dialog
        open={editing !== null}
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
          onInteractOutside={(e) => {
            if (!editing?.savedLogId) e.preventDefault();
          }}
        >
          <DialogHeader>
            <DialogTitle>
              {editing?.savedLogId ? t.logForm.photo.adjustTitle : t.logForm.photo.confirmReviewTitle}
            </DialogTitle>
            <DialogDescription>
              {editing?.savedLogId
                ? t.logForm.photo.adjustedDesc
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
              {editing?.savedLogId ? t.logForm.photo.updateRecord : t.logForm.photo.saveToToday}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
