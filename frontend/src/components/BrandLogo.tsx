import { useId } from 'react'

export function BrandLogo({compact = false}:{compact?:boolean}) {
  const mask=useId()
  const bounds=compact?'110 171 518 380':'108 170 1952 382'
  return <svg viewBox={bounds} className={compact?'brand-symbol':'brand-wordmark'} aria-hidden="true" focusable="false">
    <defs><mask id={mask} x="0" y="0" width="2172" height="724" maskUnits="userSpaceOnUse" style={{maskType:'alpha'}}>
      <image href="/chronos-logo.png" x="0" y="0" width="2172" height="724"/>
    </mask></defs>
    <g mask={`url(#${mask})`}>
      <rect className="brand-mark-fill" x="0" y="0" width="640" height="724"/>
      {!compact&&<rect className="brand-type-fill" x="640" y="0" width="1532" height="724"/>}
    </g>
  </svg>
}
