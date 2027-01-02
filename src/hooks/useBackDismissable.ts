import { useCallback, useEffect, useId, useRef } from 'react';
import {
  BackLayerPriority,
  backNavigationManager,
} from '../utils/backNavigationManager';

export interface UseBackDismissableOptions {
  open: boolean;
  priority: BackLayerPriority;
  isDirty?: () => boolean;
  onDismiss: () => void;
  id?: string;
}

export interface UseBackDismissableResult {
  requestDismiss: () => boolean;
}

export function useBackDismissable({
  open,
  priority,
  isDirty,
  onDismiss,
  id,
}: UseBackDismissableOptions): UseBackDismissableResult {
  const generatedId = useId();
  const layerId = id ?? generatedId;

  const isDirtyRef = useRef(isDirty);
  isDirtyRef.current = isDirty;

  const onDismissRef = useRef(onDismiss);
  onDismissRef.current = onDismiss;

  const openRef = useRef(open);
  openRef.current = open;

  useEffect(() => {
    if (!open) return;

    return backNavigationManager.registerLayer({
      id: layerId,
      priority,
      isDirty: () => Boolean(isDirtyRef.current?.()),
      onDismiss: () => onDismissRef.current(),
    });
  }, [open, layerId, priority]);

  const requestDismiss = useCallback((): boolean => {
    if (openRef.current) {
      return backNavigationManager.tryDismissEntry(layerId);
    }
    onDismissRef.current();
    return true;
  }, [layerId]);

  return { requestDismiss };
}
