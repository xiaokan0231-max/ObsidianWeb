import type { MarkIcon } from "../lib/housing-marks";

/** 一套自己画的图标：24 格见方、线一样粗。前一笔描线，后一笔填实。卡片、筛选栏和按钮共用，认得一处就认得另一处。 */
type Shape = [line: string, solid?: string];
const shapes = {
  chevron: ["m5 9 7 7 7-7"],
  money: ["M12 2.5a9.5 9.5 0 1 0 .01 0ZM8 7l4 5 4-5M12 12v5.5M8.5 12.3h7M8.5 15.2h7"],
  pair: ["", "M7.5 3.5a2.9 2.9 0 1 0 .01 0ZM16.5 3.5a2.9 2.9 0 1 0 .01 0ZM2.2 20.5v-5a4.5 4.5 0 0 1 4.3-4.5h2a4.5 4.5 0 0 1 2.7 1v8.5ZM12.8 20.5V12a4.5 4.5 0 0 1 2.7-1h2a4.5 4.5 0 0 1 4.3 4.5v5Z"],
  rooms: ["M2.5 4h19v16h-19ZM12 4v5M12 15v5", "M5.5 7.5H9v9H5.5ZM15 7.5h3.5v9H15Z"],
  desk: ["M2 8.5h20M4.5 8.5V20M19.5 8.5V20M13 8.5V14h6.5"],
  dry: ["M12 8.2V7a2.2 2.2 0 1 0-2.2-2.2M12 8.2l9 5.3H3ZM7.5 16.5c1.2 1.5-1.2 2.7 0 4.5M12 16.5c1.2 1.5-1.2 2.7 0 4.5M16.5 16.5c1.2 1.5-1.2 2.7 0 4.5"],
  parcel: ["M4 8.2 12 4l8 4.2v8l-8 4.3-8-4.3ZM4 8.2l8 4.3 8-4.3M12 12.5v8M8 6.2l8 4.2"],
  lock: ["M5 10.5h14V21H5ZM8 10.5V7a4 4 0 0 1 8 0v3.5M12 14.5V17"],
  lift: ["M4.5 2.5h15v19h-15Z", "m12 5.5 4 5H8ZM12 18.5l4-5H8Z"],
  basin: ["M3 12.5h18c0 3.6-3 6-6 6H9c-3 0-6-2.4-6-6ZM12 18.5v3M8.5 21.5h7M12 9.5V5.3a2.3 2.3 0 0 1 4.6 0v.9"],
  loft: ["M2.5 9.5H13M4 9.5V21M13 3v18M20 3v18M13 7h7M13 11.5h7M13 16h7M5 9.5V6h4.5v3.5"],
  fresh: ["M4 3h13v5.5H4ZM17 5.7h3.5v5.8H11v3", "M9 14.5h4V21H9Z"],
  sun: ["M12 2v2M12 20v2M2 12h2M20 12h2M5 5l1.4 1.4M17.6 17.6 19 19M19 5l-1.4 1.4M6.4 17.6 5 19", "M12 7.5a4.5 4.5 0 1 0 .01 0Z"],
  corner: ["M4 4h16v16H4Z", "M7.5 2.4h9v3.2h-9ZM18.4 7.5h3.2v9h-3.2Z"],
  near: ["M2.5 21V7h7.5v14M14 21V3h7.5v18M1.5 21h21", "M5 10.2h2.6v2.8H5ZM5 15h2.6v2.8H5ZM16.5 6.3h2.6v2.8h-2.6ZM16.5 11h2.6v2.8h-2.6ZM16.5 15.7h2.6v2.8h-2.6Z"],
  wide: ["M3.5 9V3.5H9M20.5 9V3.5H15M3.5 15v5.5H9M20.5 15v5.5H15M4 4l5.5 5.5M20 4l-5.5 5.5M4 20l5.5-5.5M20 20l-5.5-5.5"],
  tight: ["M9.5 3.5v6h-6M14.5 3.5v6h6M9.5 20.5v-6h-6M14.5 20.5v-6h6"],
  quiet: ["M20 14.5A8.5 8.5 0 1 1 9.5 4 7 7 0 0 0 20 14.5Z"],
  stove: ["M12.5 2c.5 4.2 5.5 5.5 5.5 11a6 6 0 0 1-12 .3c0-2.6 1.2-4.2 2.5-5.5.2 1.8.9 2.7 1.9 3.2C10.2 7.8 11 5 12.5 2ZM3.5 21.8h17"],
  closet: ["M4 2.5h16V19H4ZM12 2.5V19M9.3 9.5v3M14.7 9.5v3M6.5 19v2.5M17.5 19v2.5"],
  guard: ["M1.8 12C4.5 7.3 8 5 12 5s7.5 2.3 10.2 7c-2.7 4.7-6.2 7-10.2 7S4.5 16.7 1.8 12Z", "M12 9a3 3 0 1 0 .01 0Z"],
  train: ["M7 3h10a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2ZM5 10.5h14M8.5 13.8h.01M15.5 13.8h.01M8.5 17.5 6 21.5M15.5 17.5l2.5 4"],
  key: ["M8 11.5a4.5 4.5 0 1 0 .01 0ZM11.3 12.7 20.5 3.5M17 7l3 3M13.8 10.2l2.2 2.2"],
  inn: ["M4.5 8h15v12h-15ZM9 8V3h6v5M9 11.5v5M15 11.5v5"],
  road: ["M8.5 2.5l-6 19M15.5 2.5l6 19M12 3.5v2.8M12 10v3.2M12 17v4"],
  shop: ["M3 9.5l2-6h14l2 6M3 9.5c0 3.3 4.5 3.3 4.5 0 0 3.3 4.5 3.3 4.5 0 0 3.3 4.5 3.3 4.5 0 0 3.3 4.5 3.3 4.5 0M5 12.5v8h14v-8"],
  bike: ["M6 12.7a3.3 3.3 0 1 0 .01 0ZM18 12.7a3.3 3.3 0 1 0 .01 0ZM6 16l3.5-6.5h5L18 16M3 3l18 18"],
  photo: ["M8 6.5 9.5 4h5L16 6.5h3.5A1.5 1.5 0 0 1 21 8v10M18 19.5H4.5A1.5 1.5 0 0 1 3 18V8a1.5 1.5 0 0 1 1.5-1.5M3 3l18 18M9 12a3.3 3.3 0 0 0 4.7 3.8"],
  shower: ["M5 21V7a4 4 0 0 1 8 0M9.5 10.5a3.5 3.5 0 0 1 7 0ZM10 14v1.5M13 14v3M16 14v1.5M10 18v1.5M16 18v1.5"],
  washer: ["M4 3h16v18H4ZM12 9a4.5 4.5 0 1 0 .01 0ZM7 6.3h3"],
  sound: ["M15.5 9c1.3 1.8 1.3 4.2 0 6M18.5 6.5c2.6 3.3 2.6 7.7 0 11", "M4 9.5v5h3.5L12 18.5v-13L7.5 9.5Z"],
  date: ["M3.5 5h17v15.5h-17ZM3.5 10h17M8 2.8V7M16 2.8V7"],
  path: ["M9 2.5h11v19H9M2 12h12M10.5 8l4 4-4 4"],
  slope: ["M2.5 20.5v-6L15 3.5h6.5v17ZM8 20.5v-5h6v5"],
  old: ["M4.5 21V3.5h15V21M2.5 21h19M12.5 3.5 10 9l4 3-3.5 4 1.5 5"],
  stairs: ["M3 20.5h4.5V16H12v-4.5h4.5V7H21"],
  balcony: ["M7 10V3h10v7M2.5 10h19M2.5 21h19M4.5 10v11M9.5 10v11M14.5 10v11M19.5 10v11"],
  paper: ["M5 2.5h9.5L19 7v14.5H5ZM9 10h6M9 13.8h6M9 17.5h3.5"],
  smoke: ["M3 14h11v3.5H3ZM17.5 14v3.5M20.5 14v3.5M17.5 10.5c0-2-3-1.5-3-4M3 3l18 18"],
  plus: ["M12 5v14M5 12h14"],
  alert: ["M10.3 4.4a1.95 1.95 0 0 1 3.4 0l8 14A1.8 1.8 0 0 1 20.1 21H3.9a1.8 1.8 0 0 1-1.6-2.6l8-14ZM12 9v4.5M12 17h.01"],
  // 三处地方。笔记里写了自己的表情符号时用那个。
  office: ["M5 21V3h10v18M15 9h4.5v12M2.5 21h19M8 7h1M11 7h1M8 11h1M11 11h1M8 15h1M11 15h1"],
  work: ["M3 8h18v12H3ZM8.5 8V4.5h7V8M3 13h18M12 12v2.5"],
  friend: ["M3 11.5 12 3l9 8.5M5.5 9.5V21h13V9.5", "M12 18.6c-2.7-1.8-4-3.1-4-4.7a2.1 2.1 0 0 1 4-.9 2.1 2.1 0 0 1 4 .9c0 1.6-1.3 2.9-4 4.7Z"],
  ride: ["M5.5 12.5a4 4 0 1 0 .01 0ZM18.5 12.5a4 4 0 1 0 .01 0ZM5.5 16.5 8.8 9h6.4l3.3 7.5M8.8 9l4 7.5H5.5M15.2 9l-2.4 7.5M7 6.5h3.2M14.3 5.5H17"],
  walk: ["M13 8.5 10.5 14l3.5 2.8.8 5M10.5 14l-1 3.8-3 3.7M13 8.5l2.6 3.2 3.2.8M13 8.5 8.7 10l-1.5 3.3", "M13.5 1.8a2.1 2.1 0 1 0 .01 0Z"],
  // 筛选和按钮
  star: ["m12 2.8 2.8 5.9 6.4.9-4.7 4.5 1.2 6.4-5.7-3.1-5.7 3.1 1.2-6.4-4.7-4.5 6.4-.9Z"],
  compare: ["M3 5h7v14H3ZM14 5h7v14h-7Z"],
  detail: ["M5 2.8h9.5L19 7.3v13.9H5ZM14.3 3v4.6H19M8.5 12h7M8.5 16h7"],
  map: ["M12 21.5c-4.6-4.7-6.9-8.3-6.9-11.4a6.9 6.9 0 0 1 13.8 0c0 3.1-2.3 6.7-6.9 11.4Z", "M12 7.6a2.5 2.5 0 1 0 .01 0Z"],
  source: ["M20.5 12.5V19a2 2 0 0 1-2 2h-13a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h6M15 3h6v6M20.5 3.5l-9 9"],
  passport: ["M5 2.5h12a2 2 0 0 1 2 2v15a2 2 0 0 1-2 2H5ZM12 6.5a3.8 3.8 0 1 0 .01 0ZM8.2 10.3h7.6M12 6.5c-1.9 2.3-1.9 5.3 0 7.6 1.9-2.3 1.9-5.3 0-7.6M9 17.5h6"],
  tub: ["M2.5 12.5h19v1.7a5 5 0 0 1-5 5h-9a5 5 0 0 1-5-5ZM6 19.2 5 21.5M18 19.2l1 2.3M5.5 12.5V6a2.7 2.7 0 0 1 5.3-.6M9 7.5l3.3-1"],
  wifi: ["M2.5 9a14 14 0 0 1 19 0M5.8 12.7a9.2 9.2 0 0 1 12.4 0M9 16.2a4.5 4.5 0 0 1 6 0", "M12 18.2a1.4 1.4 0 1 0 .01 0Z"],
} satisfies Record<MarkIcon | string, Shape>;
export type RentalIconName = keyof typeof shapes;

export function RentalIcon({ name, size = 18, className }: { name: RentalIconName; size?: number; className?: string }) {
  const [line, solid] = shapes[name] as Shape;
  return <svg aria-hidden="true" className={className} width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round">
    {line && <path d={line} />}{solid && <path d={solid} fill="currentColor" strokeWidth=".8" />}
  </svg>;
}

/** 深入调查的标志：放大镜里一间房。卡片和表格画同一个，认得一处就认得另一处。 */
export function SurveyIcon({ size }: { size: number }) {
  return <svg aria-hidden="true" width={size} height={size} viewBox="0 0 24 24" fill="currentColor">
    <path fillRule="evenodd" d="M10.5 1.5a9 9 0 1 0 0 18 9 9 0 0 0 0-18Zm0 2.5 6 5.5H15V15h-3v-4H9v4H6V9.5H4.5Z"/>
    <path d="m17.8 14.76 4.92 4.92a2.15 2.15 0 0 1-3.04 3.04l-4.92-4.92Z"/>
  </svg>;
}

/** 半开的门：「进屋走走」的标志。 */
export function DoorIcon({ size }: { size: number }) {
  return <svg aria-hidden="true" className="rent-door" width={size * .8} height={size} viewBox="0 0 32 40">
    <path d="M4 38V2.5h24V38" fill="#fff" stroke="#221500" strokeWidth="2.8" strokeLinejoin="round"/>
    <path d="M1.5 38h29" stroke="#221500" strokeWidth="2.8" strokeLinecap="round"/>
    <path d="M5.4 3.9 17 9v31L5.4 36.6Z" fill="#d8301c" stroke="#221500" strokeWidth="1.6" strokeLinejoin="round"/>
    <circle cx="13.6" cy="22.5" r="1.4" fill="#ffd42e"/>
  </svg>;
}
