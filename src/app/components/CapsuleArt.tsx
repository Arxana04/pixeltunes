const shell = 'M14 0H114v1h3v1h2v1h2v1h2v1h1v1h1v2h1v1h1v4h1v9h-1v3h-1v2h-1v2h-1v1h-1v1h-2v1h-2v1h-2v1h-3v1H14v-1h-3v-1H9v-1H7v-1H5v-1H4v-1H3v-2H2v-2H1v-3H0v-9h1V9h1V8h1V6h1V5h1V4h2V3h2V2h2V1h3Z';
const disc = 'M15 3h7v1h3v1h2v1h1v1h1v1h1v1h1v2h1v3h1v6h-1v3h-1v2h-1v1h-1v1h-1v1h-1v1h-2v1h-3v1h-7v-1h-3v-1h-2v-1H9v-1H8v-1H7v-1H6v-2H5v-2H4v-8h1v-2h1V9h1V8h1V7h1V6h1V5h2V4h3Z';

export function CapsuleArt() {
  return <svg aria-hidden="true" className="absolute inset-0 w-full h-full" viewBox="0 0 128 35" shapeRendering="crispEdges">
    <path d={shell} fill="#1e1928"/>
    <path d={shell} transform="translate(1 1) scale(.984375 .943)" fill="#fbe0e5"/>
    <path d={shell} transform="translate(2 2) scale(.969 .914)" fill="#ae7983"/>
    <path d={shell} transform="translate(2 2) scale(.969 .886)" fill="#e8bbc1"/>
    <path d={disc} transform="translate(1 1)" fill="#ad7982"/>
    <path d={disc} fill="#1c1c20" stroke="#09080d"/>
    <g fill="none" stroke="#45444b">
      <path d="M6.5 15v-3h1v-2h1V9h1V8h1V7h2V6h2M9.5 15v-2h1v-2h1v-1h1V9h1V8h3M12 14v-2h1v-1h1v-1h3M21 28h3v-1h2v-1h1v-1h1v-2h1v-2M21 26h2v-1h2v-1h1v-1h1v-2"/>
    </g>
    <path fill="#c7595b" stroke="#10080e" d="M15 11.5h6v1h2v2h1v5h-1v1h-1v1h-7v-1h-2v-2h-1v-4h1v-2h2Z"/>
    <path fill="#440f19" d="M18 16h1v2h-1z"/>
    <path fill="#606570" stroke="#36313b" d="M34 4h5v8h-1v2h-4v-1h-1V5h1Z"/>
    <path fill="#effaff" stroke="#11141d" d="M38 2.5h2v2h-1v1h-1v1h-1v1h-1v2h-1v2h-1v2h-1v2h-1v2h-1v1h-1v1h-1v1h-1v1h-1v1h-2v2h-3v-3h3v-1h2v-1h1v-1h1v-1h1v-2h1v-2h1v-2h1v-2h1v-2h1v-2h2v-1h1Z"/>
    <path fill="#e4f6ff" d="M38 3h1v1h-1zM37 4h1v1h-1zM36 5h1v1h-1zM35 6h1v2h-1zM34 8h1v2h-1zM33 10h1v2h-1zM32 12h1v2h-1zM31 14h1v2h-1zM30 16h1v1h-1zM29 17h1v1h-1zM28 18h1v1h-1zM27 19h1v1h-1zM26 20h1v1h-1zM22 21h4v1h-4z"/>
    <path fill="#90a1ad" d="M22 23h3v1h-3zM34 8h1v2h-1zM36 6h1v1h-1zM38 4h1v1h-1zM36 12h2v1h-2z"/>
  </svg>;
}

const key = 'M4 0h5v1h2v1h1v2h1v5h-1v2h-1v1H9v1H4v-1H2v-1H1V9H0V4h1V2h1V1h2Z';

export function TransportIcon({ action }: { action: 'previous' | 'next' | 'play' | 'pause' }) {
  const main = action === 'play' || action === 'pause';
  return <svg aria-hidden="true" viewBox="0 0 13 14" shapeRendering="crispEdges">
    <path d={key} transform="translate(0 1)" fill="#a5747c"/>
    <path d={key} fill={main ? '#670823' : '#686569'}/>
    <path d={key} transform="translate(1 1) scale(.846)" fill={main ? '#a51d3d' : '#b5b5b4'}/>
    <path fill={main ? '#de5262' : '#dedddd'} d="M4 1h5v1H4zM2 2h1v1H2zM10 2h1v1h-1z"/>
    {main ? <path fill="white" d={action === 'pause' ? 'M4 3h2v7H4zM7 3h2v7H7z' : 'M5 3h1v1h2v1h1v1h1v1H9v1H8v1H6v1H5z'}/> :
      <path fill="currentColor" transform={action === 'previous' ? 'translate(13 0) scale(-1 1)' : undefined}
        d="M3 4h1v1h1v1h1v1H5v1H4v1H3zM7 4h1v1h1v1h1v1H9v1H8v1H7z"/>}
  </svg>;
}
