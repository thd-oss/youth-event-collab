import { MokjangGroup } from '../types/finance';

export interface FormattedMokjangDisplay {
  /** 괄호 내 중복 목자명을 정리한 목장명 (예: "1목장") */
  shortName: string;
  /** 호칭("목자"/"리더")을 제거한 담당자명 (예: "김송연") */
  leader: string;
  /** 중복 없이 조합한 단일 표기 (예: "1목장 · 김송연") */
  title: string;
}

/**
 * 목장명(예: "1목장 (김송연 목장)")과 목자명(예: "김송연 목자") 결합 시
 * 발생하는 이름·호칭 중복을 단일 규칙으로 정규화한다.
 * 원본 저장 데이터는 수정하지 않아 Google Drive 동기화 호환을 유지한다.
 */
export function formatMokjangDisplay(
  mokjang: Pick<MokjangGroup, 'name' | 'leaderName'>
): FormattedMokjangDisplay {
  const rawName = (mokjang.name || '').trim();
  const rawLeader = (mokjang.leaderName || '').trim();
  const leader = rawLeader.replace(/\s*(목자|리더)$/, '').trim();

  let shortName = rawName;
  const parenMatch = rawName.match(/\(([^)]*)\)/);
  if (parenMatch) {
    const inner = parenMatch[1].trim();
    const outer = rawName
      .replace(/\s*\([^)]*\)\s*/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
    const isLeaderDuplicate =
      Boolean(leader) && inner.includes(leader);
    if (outer && isLeaderDuplicate) {
      shortName = outer;
    }
  }

  const title =
    leader && !shortName.includes(leader)
      ? `${shortName} · ${leader}`
      : shortName;

  return { shortName, leader, title };
}
