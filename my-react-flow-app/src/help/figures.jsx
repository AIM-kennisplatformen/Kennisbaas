/**
 * Drawings under manual rows: a 132×64 drawing shown at 264×128, in the editor's own colours.
 * Keep text at 4.4 units or more (≈9 px on screen).
 *
 * FIGURES RULE (also in AGENTS.md): a drawing follows what the editor draws.
 * When CustomNode, graphProjection (arrows), the wiki link styles in App.css /
 * index.css, SubsetTagControl, IdentityPanel or the wiki toolbar change how
 * something looks, change its drawing here in the same commit.
 *
 * Drawings are decoration (aria-hidden); the row text carries the meaning.
 */
import { cn } from '@/lib/utils';

const C = {
  card: '#f7f3ed',
  open: '#ebe4da',
  selected: '#dce6f0',
  rule: '#e6dfd3',
  ink: '#292524',
  inkSoft: '#57534e',
  muted: '#a8a29e',
  arrow: '#6b5e54',
  typeA: '#5b7fa6',
  typeB: '#b4775b',
  unplaced: '#fdf3c4',
  beam: '#ef4444',
  broken: '#6b7280',
  badge: '#dc2626',
  handle: '#64748b',
  slate: '#cbd5e1',
  chipFill: '#f0f9ff',
  chipBorder: '#7dd3fc',
  chipInk: '#082f49',
  heldOutline: '#94a3b8',
  badgeInk: '#475569',
};
const SANS = 'Overpass, ui-sans-serif, system-ui, sans-serif';

function Card({ x, y, w = 40, h = 22, color = C.typeA, title, fill = C.card, type, font = SANS, opacity = 1, size = 6 }) {
  return (
    <g opacity={opacity}>
      <rect x={x} y={y} width={w} height={h} rx={4} fill={fill} stroke={C.rule} strokeWidth={0.75} />
      <rect x={x} y={y} width={w - 3} height={1} fill={color} />
      <rect x={x} y={y} width={type ? Math.max(14, type.length * 3.6 + 5) : 12} height={6} rx={1} fill={color} />
      {type && (
        <text x={x + 2} y={y + 4.8} fontSize={4.4} fontWeight={600} letterSpacing={0.4} fill="#fff" fontFamily={SANS}>
          {type}
        </text>
      )}
      {title && (
        <text x={x + w / 2} y={y + h / 2 + 3.5} textAnchor="middle" fontSize={size} fontWeight={600} fill={C.ink} fontFamily={font}>
          {title}
        </text>
      )}
    </g>
  );
}

function Arrow({ x1, y1, x2, y2, color = C.arrow, width = 1, head = 'end' }) {
  const angle = Math.atan2(y2 - y1, x2 - x1);
  const [hx, hy, a] = head === 'end' ? [x2, y2, angle] : [x1, y1, angle + Math.PI];
  const point = (offset) => `${hx - 4 * Math.cos(a + offset)},${hy - 4 * Math.sin(a + offset)}`;
  return (
    <g>
      <line x1={x1} y1={y1} x2={x2} y2={y2} stroke={color} strokeWidth={width} />
      <polygon points={`${hx},${hy} ${point(0.45)} ${point(-0.45)}`} fill={color} />
    </g>
  );
}

function Label({ x, y, children, size = 5, color = C.inkSoft, anchor = 'middle', weight = 400, italic = false }) {
  return (
    <text
      x={x}
      y={y}
      textAnchor={anchor}
      fontSize={size}
      fontWeight={weight}
      fontStyle={italic ? 'italic' : undefined}
      fill={color}
      fontFamily={SANS}
    >
      {children}
    </text>
  );
}

const DRAWINGS = {
  // The editor at a glance: panel left, map behind, publish control and identity
  // top right, status bottom left, grouped action bar and protruding help book bottom right.
  screen: () => (
    <>
      <rect x={4} y={4} width={124} height={56} rx={3} fill="#fff" stroke={C.rule} />
      <rect x={8} y={9} width={38} height={44} rx={2.5} fill={C.open} />
      <rect x={8} y={9} width={12} height={3} fill={C.typeA} />
      <rect x={12} y={16} width={24} height={2.5} rx={1} fill={C.ink} opacity={0.75} />
      {[22, 26, 30, 34].map((y) => <rect key={y} x={12} y={y} width={y === 34 ? 18 : 28} height={1.4} rx={0.7} fill={C.muted} />)}
      <Label x={27} y={49} size={4.4}>panel</Label>
      <rect x={48} y={8} width={34} height={9} rx={2} fill="#fff" stroke={C.slate} strokeWidth={0.75} />
      <circle cx={53} cy={12.5} r={2} fill="none" stroke={C.inkSoft} strokeWidth={0.5} />
      <rect x={57} y={9.5} width={23} height={6} rx={1.5} fill={C.typeA} />
      <Label x={68.5} y={13.9} size={4.4} color="#fff" weight={600}>Publish</Label>
      <rect x={86} y={8} width={38} height={9} rx={2} fill="#fff" stroke={C.slate} strokeWidth={0.75} />
      <rect x={89} y={11} width={16} height={1.6} rx={0.8} fill={C.inkSoft} />
      <circle cx={116} cy={12.5} r={3.5} fill="#14b8a6" />
      <Card x={60} y={22} w={22} h={12} />
      <Card x={96} y={32} w={22} h={12} color={C.typeB} />
      <Arrow x1={82} y1={30} x2={96} y2={36} color={C.muted} width={0.75} />
      <Label x={62} y={53} size={4.4}>map</Label>
      <rect x={8} y={56} width={30} height={1.4} rx={0.7} fill={C.muted} />
      <rect x={73} y={49} width={54} height={6} rx={1.5} fill="#fff" stroke={C.rule} />
      <line x1={97} y1={50} x2={97} y2={54} stroke={C.rule} strokeWidth={0.5} />
      <circle cx={77.5} cy={53} r={0.8} fill="none" stroke={C.inkSoft} strokeWidth={0.5} />
      <path d="M78 52.5l2-2 M78 52.5l2 1.5" fill="none" stroke={C.inkSoft} strokeWidth={0.5} />
      <rect x={84} y={50} width={2.5} height={3.5} fill="none" stroke={C.inkSoft} strokeWidth={0.5} />
      <path d="M85 49h2.5v3.5 M91.5 50h3v4h-3z" fill="none" stroke={C.inkSoft} strokeWidth={0.5} />
      <rect x={92} y={49.5} width={2} height={1} fill="#fff" stroke={C.inkSoft} strokeWidth={0.5} />
      <path d="M99 52h2a1.5 1.5 0 0 1 0 3 M100.5 50.5L99 52l1.5 1.5 M108 52h-2a1.5 1.5 0 0 0 0 3 M106.5 50.5L108 52l-1.5 1.5" fill="none" stroke={C.inkSoft} strokeWidth={0.5} />
      <line x1={110} y1={50} x2={110} y2={54} stroke={C.rule} strokeWidth={0.5} />
      <path d="M114 50h-1.5v1.5 M115 50h1.5v1.5 M114 54h-1.5v-1.5 M115 54h1.5v-1.5" fill="none" stroke={C.inkSoft} strokeWidth={0.5} />
      <circle cx={123} cy={52} r={4.5} fill="#fff" stroke={C.rule} />
      <path d="M123 50.5c-1-.8-2-.8-3-.5v3c1-.3 2-.3 3 .5 1-.8 2-.8 3-.5v-3c-1-.3-2-.3-3 .5v3" fill="none" stroke={C.inkSoft} strokeWidth={0.5} strokeLinejoin="round" />
    </>
  ),

  // A card: type tab, colour line, title, a detail line.
  card: () => (
    <>
      <rect x={34} y={10} width={64} height={44} rx={6} fill={C.card} stroke={C.rule} />
      <rect x={34} y={10} width={60} height={1.4} fill={C.typeA} />
      <rect x={34} y={10} width={18} height={7} rx={1.5} fill={C.typeA} />
      <Label x={37} y={15.2} size={4.4} color="#fff" anchor="start" weight={600}>SONG</Label>
      <Label x={66} y={31} size={7} color={C.ink} weight={600}>First Light</Label>
      <Label x={66} y={40} size={5}>2019</Label>
      <Label x={66} y={47} size={5}>Debut</Label>
      <Label x={43} y={8} size={4.4} anchor="middle">type</Label>
    </>
  ),

  // The open concept larger, its neighbours clear, the rest faded.
  focus: () => (
    <>
      <Arrow x1={36} y1={38} x2={20} y2={46} />
      <Arrow x1={78} y1={26} x2={96} y2={17} />
      <Arrow x1={110} y1={26} x2={110} y2={40} color={C.muted} width={0.6} />
      <Card x={36} y={20} w={42} h={26} fill={C.open} title="Open" size={7} />
      <Card x={4} y={40} w={28} h={16} color={C.typeB} title="Near" size={5} />
      <Card x={96} y={6} w={28} h={16} color={C.typeB} title="Near" size={5} />
      <Card x={98} y={40} w={26} h={16} title="Far" size={5} opacity={0.3} />
    </>
  ),

  // Unfinished: typewriter title and the red line that circles the card.
  unfinished: () => (
    <>
      <Card x={30} y={15} w={72} h={34} type="UFC" color={C.muted} title="????" font="Courier New, Courier, monospace" size={8} />
      <rect x={27} y={12} width={78} height={40} rx={8} fill="none" stroke={C.beam} strokeWidth={1.4} strokeDasharray="22 96" strokeLinecap="round" />
      <rect x={27} y={12} width={78} height={40} rx={8} fill="none" stroke={C.beam} strokeOpacity={0.2} strokeWidth={0.8} />
    </>
  ),

  // Point at a card for its dots, then drag from one to another card.
  handles: () => (
    <>
      <Card x={10} y={21} w={38} h={22} title="Ana" />
      {[[29, 21], [48, 32], [29, 43], [10, 32]].map(([cx, cy]) => (
        <circle key={`${cx}-${cy}`} cx={cx} cy={cy} r={2} fill="#fff" stroke={C.handle} strokeWidth={1} />
      ))}
      <path d="M50 32 C 66 32, 72 24, 86 24" fill="none" stroke={C.handle} strokeWidth={1} strokeDasharray="2.5 2" />
      <Card x={88} y={13} w={36} h={22} color={C.typeB} title="Guitar" />
      <Label x={68} y={46} size={5}>drag from a dot</Label>
    </>
  ),

  // The arrow shows how the name reads; Flip Direction turns it around.
  direction: () => (
    <>
      <Card x={6} y={6} w={30} h={16} title="Ana" size={5.5} />
      <Card x={96} y={6} w={30} h={16} color={C.typeB} title="Guitar" size={5.5} />
      <Arrow x1={36} y1={14} x2={96} y2={14} />
      <rect x={52} y={9.5} width={28} height={8} rx={1.5} fill="#fff" fillOpacity={0.85} />
      <Label x={66} y={15.5} size={5}>plays</Label>
      <Card x={6} y={40} w={30} h={16} title="Ana" size={5.5} />
      <Card x={96} y={40} w={30} h={16} color={C.typeB} title="Guitar" size={5.5} />
      <Arrow x1={36} y1={48} x2={96} y2={48} head="start" />
      <rect x={48} y={43.5} width={36} height={8} rx={1.5} fill="#fff" fillOpacity={0.85} />
      <Label x={66} y={49.5} size={5}>played by</Label>
      <Label x={66} y={33} size={4.4} color={C.muted}>Flip direction</Label>
    </>
  ),

  // The toolbar that appears over selected text.
  toolbar: () => (
    <>
      <rect x={3} y={8} width={126} height={22} rx={5} fill="#fff" stroke={C.rule} />
      {[['B', 9, 700], ['I', 16, 400], ['</>', 25, 400]].map(([glyph, x, weight]) => (
        <text key={glyph} x={x} y={22} textAnchor="middle" fontSize={6.5} fontWeight={weight} fontStyle={glyph === 'I' ? 'italic' : undefined} fill={C.ink} fontFamily={SANS}>
          {glyph}
        </text>
      ))}
      <line x1={32} y1={12} x2={32} y2={26} stroke={C.rule} />
      <rect x={35} y={13} width={31} height={12} rx={2} fill="#fff" stroke={C.rule} />
      <Label x={38} y={21} size={5} color={C.ink} anchor="start">Paragraph</Label>
      <path d="M62 18 l1.6 1.8 l1.6 -1.8" fill="none" stroke={C.inkSoft} strokeWidth={0.7} />
      <line x1={69} y1={12} x2={69} y2={26} stroke={C.rule} />
      {[['•', 74], ['1.', 81], ['”', 88]].map(([glyph, x]) => (
        <text key={glyph} x={x} y={22} textAnchor="middle" fontSize={6.5} fill={C.ink} fontFamily={SANS}>{glyph}</text>
      ))}
      <Label x={98} y={21.5} size={5} color={C.ink}>code</Label>
      <line x1={105} y1={12} x2={105} y2={26} stroke={C.rule} />
      <circle cx={111} cy={19} r={3.4} fill="none" stroke={C.ink} strokeWidth={0.8} />
      <path d="M107.6 19 h6.8 M111 15.6 c-2 2-2 4.8 0 6.8 M111 15.6 c2 2 2 4.8 0 6.8" fill="none" stroke={C.ink} strokeWidth={0.6} />
      <rect x={118} y={15.5} width={7} height={7} rx={1.5} fill="none" stroke={C.ink} strokeWidth={0.8} />
      <path d="M14 38 h104" stroke={C.muted} strokeWidth={0.6} />
      <rect x={38} y={44} width={56} height={9} fill={C.selected} />
      <Label x={66} y={50.6} size={5.5} color={C.ink}>selected text</Label>
    </>
  ),

  // Link states: linked, relation missing, concept not found, other domain.
  'link-states': () => (
    <>
      <rect x={8} y={8} width={44} height={11} rx={2.5} fill={C.typeA} fillOpacity={0.1} />
      <Label x={30} y={15.6} size={5.5} color={C.typeA}>Guitar</Label>
      <line x1={14} y1={17.2} x2={46} y2={17.2} stroke={C.typeA} strokeOpacity={0.4} strokeWidth={0.5} />
      <Label x={30} y={26} size={4.4}>linked</Label>

      <rect x={72} y={8} width={44} height={11} rx={2.5} fill={C.broken} fillOpacity={0.14} />
      <Label x={90} y={15.6} size={5.5} color={C.broken}>Guitar</Label>
      <line x1={78} y1={13.5} x2={102} y2={13.5} stroke={C.broken} strokeWidth={0.9} />
      <circle cx={110} cy={13.5} r={3} fill={C.badge} />
      <Label x={110} y={15.4} size={4.4} color="#fff" weight={700}>!</Label>
      <Label x={94} y={26} size={4.4}>relation missing</Label>

      <rect x={8} y={36} width={44} height={11} rx={2.5} fill={C.broken} fillOpacity={0.14} />
      <Label x={26} y={43.6} size={5.5} color={C.broken}>Banjo</Label>
      <line x1={14} y1={41.5} x2={38} y2={41.5} stroke={C.broken} strokeWidth={0.9} />
      <circle cx={46} cy={41.5} r={3} fill={C.badge} />
      <Label x={46} y={43.4} size={4.4} color="#fff" weight={700}>!</Label>
      <Label x={30} y={54} size={4.4}>concept not found</Label>

      <Label x={94} y={43.6} size={5.5} color={C.typeB}>Policy</Label>
      <line x1={80} y1={45.4} x2={108} y2={45.4} stroke={C.broken} strokeWidth={0.8} strokeDasharray="0.9 1.1" />
      <Label x={94} y={54} size={4.4}>other domain</Label>
    </>
  ),

  // A selection box over two cards; selected cards turn light blue.
  selection: () => (
    <>
      <Card x={4} y={42} w={26} h={16} title="Out" size={5} />
      <rect x={22} y={6} width={100} height={46} rx={2} fill={C.handle} fillOpacity={0.06} stroke={C.handle} strokeWidth={0.8} strokeDasharray="3 2" />
      <Card x={30} y={14} w={34} h={18} fill={C.selected} title="In" size={5.5} />
      <Card x={78} y={26} w={34} h={18} fill={C.selected} color={C.typeB} title="In" size={5.5} />
    </>
  ),

  // Domain tags under the title in the panel.
  domains: () => (
    <>
      <rect x={4} y={6} width={124} height={52} rx={4} fill={C.open} />
      <Label x={10} y={18} size={7} color={C.ink} anchor="start" weight={600}>Data catalogue</Label>
      <Label x={10} y={33} size={4.4} color={C.muted} anchor="start" weight={600}>Domain</Label>
      <rect x={34} y={27} width={50} height={9} rx={4.5} fill="#fff" fillOpacity={0.6} stroke="#d6d3d1" strokeWidth={0.6} />
      <Label x={55} y={33.2} size={4.4} color={C.inkSoft}>Data Quality</Label>
      <Label x={78} y={33.2} size={4.4} color={C.muted}>×</Label>
      <rect x={88} y={27} width={22} height={9} rx={4.5} fill="none" stroke="#d6d3d1" strokeWidth={0.6} strokeDasharray="1.5 1" />
      <Label x={99} y={33.2} size={4.4} color={C.inkSoft}>+ Add</Label>
      <rect x={34} y={41} width={38} height={9} rx={4.5} fill="#fff" fillOpacity={0.6} stroke="#d6d3d1" strokeWidth={0.6} />
      <Label x={50} y={47.2} size={4.4} color={C.inkSoft}>DataOps</Label>
      <Label x={66} y={47.2} size={4.4} color={C.muted}>×</Label>
    </>
  ),

  // The identity cluster: knowledge base, team, you (larger), the others.
  presence: () => (
    <>
      <rect x={3} y={18} width={126} height={26} rx={4} fill="#fff" stroke={C.slate} />
      <Label x={7} y={26} size={4.4} color={C.muted} anchor="start" weight={600}>Knowledge base</Label>
      <Label x={7} y={35} size={5.5} color={C.ink} anchor="start" weight={600}>Music</Label>
      <Label x={47} y={26} size={4.4} color={C.muted} anchor="start" weight={600}>Team</Label>
      <Label x={47} y={35} size={5.5} color={C.ink} anchor="start" weight={600}>Curators</Label>
      <circle cx={84} cy={31} r={10.5} fill="#14b8a6" stroke="#fff" strokeWidth={1.4} />
      <Label x={84} y={33} size={6} color="#fff" weight={600}>Ad</Label>
      <circle cx={102} cy={31} r={5} fill="#f97316" stroke="#fff" strokeWidth={1} />
      <circle cx={110} cy={31} r={5} fill="#8b5cf6" stroke="#fff" strokeWidth={1} />
      <circle cx={118} cy={31} r={5} fill="#334155" stroke="#fff" strokeWidth={1} />
      <Label x={118} y={32.7} size={4.4} color="#fff" weight={600}>+2</Label>
      <Label x={84} y={54} size={5}>you</Label>
      <Label x={110} y={54} size={5}>others</Label>
    </>
  ),

  // The Search drawer: field suggestions directly below the search box.
  'search-box': () => (
    <>
      <rect x={10} y={0} width={104} height={64} fill="hsl(215 30% 15%)" />
      <Label x={21} y={9} size={5.6} weight={600} color="#fff" anchor="start">Search and filter</Label>
      <path d="M10 12h104" stroke="#4a5565" strokeWidth={0.5} />
      <rect x={19} y={16} width={86} height={11} rx={2} fill="#101828" stroke={C.chipBorder} strokeWidth={0.6} />
      <rect x={22} y={17.5} width={45} height={8} rx={4} fill={C.chipFill} stroke={C.chipBorder} strokeWidth={0.6} />
      <Label x={25} y={23} size={4.1} color={C.chipInk} anchor="start">Birth Year: 1926</Label>
      <path d="M62.2 20.2l2.6 2.6 M64.8 20.2l-2.6 2.6" fill="none" stroke={C.chipInk} strokeWidth={0.5} />
      <line x1={70} y1={18.5} x2={70} y2={24.5} stroke="#fff" strokeWidth={0.6} />
      <rect x={19} y={27} width={86} height={33} rx={2} fill="#101828" stroke="#4a5565" strokeWidth={0.6} />
      {[['is a', 'Concept type', 33], ['finished', 'Completion status', 39], ['has', 'Field presence', 45], ['Birth Place', '', 51], ['Birth Year', '', 57]].map(([label, detail, y], index) => (
        <g key={label}>
          {index === 0 && <rect x={19} y={y - 4.7} width={86} height={6.8} rx={1.5} fill="#364153" />}
          <Label x={21} y={y} size={5} color="#fff" anchor="start" weight={600}>{label}</Label>
          {detail && <Label x={102} y={y} size={4.8} color={C.slate} anchor="end">{detail}</Label>}
        </g>
      ))}
    </>
  ),

  // A held card with a dashed outline and its hidden-neighbour toggle.
  'held-card': () => (
    <>
      <rect x={38} y={16} width={46} height={26} rx={6} fill="none" stroke={C.heldOutline} strokeWidth={1.2} strokeDasharray="3 2" />
      <Card x={40} y={18} w={42} h={22} title="Held" />
      <rect x={69} y={17} width={26} height={8} rx={4} fill="#fff" stroke={C.heldOutline} strokeWidth={0.7} />
      <Label x={82} y={22.6} size={4.8} color={C.badgeInk} weight={600}>reveal 2</Label>
      <Label x={100} y={20} size={4.4} anchor="start">hidden</Label>
      <Label x={100} y={25} size={4.4} anchor="start">neighbours</Label>
      <Label x={61} y={55} size={4.4}>dashed: held outside the filter</Label>
    </>
  ),
};

/** One drawing by id at 264×128 (scaled down on narrow screens), framed like a small card on warm paper. */
export function Figure({ id, className }) {
  const Drawing = DRAWINGS[id];
  if (!Drawing) return null;
  return (
    <svg
      viewBox="0 0 132 64"
      width="264"
      height="128"
      aria-hidden="true"
      focusable="false"
      data-figure={id}
      className={cn('h-auto w-[264px] max-w-full shrink-0 rounded-lg border border-[#ddd5c8] bg-[#fbf8f3]', className)}
    >
      <Drawing />
    </svg>
  );
}

Figure.ids = Object.keys(DRAWINGS);
