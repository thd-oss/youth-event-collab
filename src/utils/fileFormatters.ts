import { DriveFileCategory } from '../types/domain';

export function classifyDriveFileCategory(
  fileName: string,
  mimeType: string
): DriveFileCategory {
  const lowerName = fileName.toLowerCase();
  const lowerMime = (mimeType || '').toLowerCase();

  if (
    lowerMime.startsWith('video/') ||
    /\.(mp4|mov|mkv|avi|webm|m4v|wmv)$/.test(lowerName)
  ) {
    return 'video';
  }

  if (
    lowerMime.includes('presentation') ||
    lowerMime.includes('powerpoint') ||
    /\.(ppt|pptx|key|odp)$/.test(lowerName)
  ) {
    return 'slide';
  }

  if (
    lowerMime.startsWith('image/') ||
    /\.(png|jpe?g|gif|webp|svg|heic|psd|ai|eps)$/.test(lowerName)
  ) {
    return 'image';
  }

  if (
    lowerMime.includes('pdf') ||
    lowerMime.includes('word') ||
    lowerMime.includes('document') ||
    lowerMime.includes('spreadsheet') ||
    lowerMime.includes('excel') ||
    lowerMime.startsWith('text/') ||
    /\.(pdf|docx?|xlsx?|csv|hwp|hwpx|txt|md)$/.test(lowerName)
  ) {
    return 'document';
  }

  return 'etc';
}

export function formatFileSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  let idx = 0;
  let val = bytes;
  while (val >= 1024 && idx < units.length - 1) {
    val /= 1024;
    idx += 1;
  }
  return idx === 0 ? `${Math.round(val)} ${units[idx]}` : `${val.toFixed(val >= 100 ? 0 : 1)} ${units[idx]}`;
}

export const DRIVE_CATEGORY_LABELS: Record<DriveFileCategory, string> = {
  video: '영상',
  slide: '슬라이드',
  image: '이미지·포스터',
  document: '문서·예산',
  etc: '기타 파일',
};
