import { useCallback, useEffect, useId, useRef } from 'react';
import {
  BackLayerPriority,
  backNavigationManager,
} from '../utils/backNavigationManager';

export interface UseBackDismissableOptions {
  open: boolean;
  priority: BackLayerPriority;
  /** 선언적 dirty 플래그 — true 전환 시 사용자 입력 시점 히스토리 보호 슬롯을 추가한다 */
  dirty?: boolean;
  /** 최신 dirty 상태 조회 콜백 (폴백 및 popstate 시점 정밀 판정용) */
  isDirty?: () => boolean;
  onDismiss: () => void;
  id?: string;
}

export interface UseBackDismissableResult {
  requestDismiss: () => boolean;
  markDirty: () => void;
}

export function useBackDismissable({
  open,
  priority,
  dirty = false,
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

  useEffect(() => {
    if (open && dirty) {
      backNavigationManager.markLayerDirty(layerId, true);
    }
  }, [open, dirty, layerId]);

  const markDirty = useCallback(() => {
    if (openRef.current) {
      backNavigationManager.markLayerDirty(layerId, true);
    }
  }, [layerId]);

  const requestDismiss = useCallback((): boolean => {
    if (openRef.current) {
      return backNavigationManager.requestLayerDismiss(layerId);
    }
    onDismissRef.current();
    return true;
  }, [layerId]);

  return { requestDismiss, markDirty };
}
