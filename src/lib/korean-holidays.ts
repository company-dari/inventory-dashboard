/**
 * 한국 공휴일 + 지급 예정일 계산
 *
 * 지급 예정일 = 확인 완료일 기준 이번/다음 달 15일
 * 확인일 ≤ 15 → 이번 달 15일 / 확인일 > 15 → 다음 달 15일
 * 15일이 주말/공휴일이면 직전 영업일
 */

const KOREAN_HOLIDAYS: Set<string> = new Set([
  // 2025
  '2025-01-01', // 신정
  '2025-01-28', '2025-01-29', '2025-01-30', // 설날 연휴
  '2025-03-01', '2025-03-03', // 삼일절 + 대체공휴일
  '2025-05-05', '2025-05-06', // 어린이날 + 부처님오신날
  '2025-06-06', // 현충일
  '2025-08-15', // 광복절
  '2025-10-03', // 개천절
  '2025-10-05', '2025-10-06', '2025-10-07', '2025-10-08', // 추석 연휴 + 대체
  '2025-10-09', // 한글날
  '2025-12-25', // 성탄절
  // 2026
  '2026-01-01', // 신정
  '2026-02-16', '2026-02-17', '2026-02-18', // 설날 연휴
  '2026-03-01', '2026-03-02', // 삼일절 + 대체공휴일
  '2026-05-05', // 어린이날
  '2026-05-24', '2026-05-25', // 부처님오신날 + 대체
  '2026-06-06', // 현충일
  '2026-08-15', '2026-08-17', // 광복절 + 대체
  '2026-09-24', '2026-09-25', '2026-09-26', // 추석 연휴
  '2026-10-03', '2026-10-05', // 개천절 + 대체
  '2026-10-09', // 한글날
  '2026-12-25', // 성탄절
]);

function toDateStr(d: Date): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const dd = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${dd}`;
}

/** 영업일 여부 (주말·공휴일이 아닌 날) */
export function isBusinessDay(date: Date): boolean {
  const day = date.getDay();
  if (day === 0 || day === 6) return false; // 주말
  return !KOREAN_HOLIDAYS.has(toDateStr(date));
}

/** 주말/공휴일이면 직전 영업일 반환 */
export function getPreviousBusinessDay(date: Date): Date {
  const d = new Date(date);
  while (!isBusinessDay(d)) {
    d.setDate(d.getDate() - 1);
  }
  return d;
}

/**
 * 지급 예정일 계산
 * 기준일 = 관리자 확인 완료일 (지급 대기로 전환 시점)
 *
 *   확인일 ≤ 15일  → 이번 달 15일
 *   확인일 > 15일  → 다음 달 15일
 *   15일이 비영업일이면 직전 영업일
 *
 * 한 번 계산된 예정일은 고정 (재계산 금지)
 */
export function getNextPaymentDate(confirmationDate: Date): Date {
  const d = new Date(confirmationDate);
  const dayOfMonth = d.getDate();

  if (dayOfMonth <= 15) {
    // 이번 달 15일
    d.setDate(15);
  } else {
    // 다음 달 15일
    d.setMonth(d.getMonth() + 1);
    d.setDate(15);
  }
  // 비영업일이면 직전 영업일
  return getPreviousBusinessDay(d);
}

const DAY_NAMES = ['일', '월', '화', '수', '목', '금', '토'];

/** "2025년 7월 15일 (화)" 형식 */
export function formatPaymentDate(date: Date): string {
  const y = date.getFullYear();
  const m = date.getMonth() + 1;
  const d = date.getDate();
  const day = DAY_NAMES[date.getDay()];
  return `${y}년 ${m}월 ${d}일 (${day})`;
}

/** ISO 날짜 문자열 → 포맷 */
export function formatPaymentDateStr(dateStr: string): string {
  return formatPaymentDate(new Date(dateStr));
}
