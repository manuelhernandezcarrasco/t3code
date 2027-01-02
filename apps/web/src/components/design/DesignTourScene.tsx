import {
  BotIcon,
  CameraIcon,
  CheckIcon,
  HammerIcon,
  MousePointer2Icon,
  StarIcon,
  type LucideIcon,
} from "lucide-react";
import { useId, type ReactNode } from "react";

import { cn } from "~/lib/utils";

export type DesignTourStep = 0 | 1 | 2 | 3;

const PAGE = { width: 140, height: 168 };
const LINE = "fill-muted-foreground/25";
const SOFT = "fill-muted-foreground/12";

/** One drawing of the canvas that moves on with the steps, so each picks up where the last ended. */
export function DesignTourScene({ step }: { readonly step: DesignTourStep }) {
  const dots = useId();
  const main = [
    { x: 364, y: 36 },
    { x: 128, y: 14 },
    { x: 210, y: 36 },
    { x: 56, y: 36 },
  ][step]!;
  return (
    <div aria-hidden className="overflow-hidden rounded-xl border bg-background">
      <svg viewBox="0 0 560 240" className="block w-full" fill="none">
        <pattern id={dots} width={24} height={24} patternUnits="userSpaceOnUse">
          <circle cx={4} cy={12} r={1} className="fill-border" />
        </pattern>
        <rect width={560} height={240} fill={`url(#${dots})`} />
        <Actor shown={step === 0} x={56} y={50}>
          <AppWindow />
        </Actor>
        <Actor shown={step === 0} x={305} y={120}>
          <path d="M-44 0H44" className="stroke-2 stroke-border" strokeDasharray="4 5" />
          <Badge icon={CameraIcon} />
        </Actor>

        <Actor shown={step === 2} x={46} y={36}>
          <CardsPage />
        </Actor>
        <Actor shown={step === 1 || step === 2} x={step === 1 ? 292 : 374} y={step === 1 ? 14 : 36}>
          <SplitPage />
          <Actor shown={step === 1} x={0} y={0}>
            <rect {...PAGE} rx={6} className="stroke-2 stroke-info" strokeDasharray="5 4" />
            <rect x={92} y={8} width={40} height={20} rx={10} className="fill-card stroke-border" />
            <BotIcon x={99} y={11} size={14} className="text-foreground" />
            <circle cx={122} cy={18} r={3} className="fill-info" />
          </Actor>
        </Actor>

        <Actor shown x={main.x} y={main.y}>
          <HeroPage />
          <Actor shown={step === 1} x={0} y={0}>
            <rect x={11} y={77} width={50} height={20} rx={6} className="stroke-2 stroke-info" />
            <MousePointer2Icon
              x={52}
              y={90}
              size={18}
              className="fill-foreground stroke-background"
            />
          </Actor>
          <Actor shown={step >= 2} x={PAGE.width - 4} y={4}>
            <circle r={13} className="fill-card stroke-border" />
            <StarIcon x={-7} y={-7} size={14} className="fill-warning stroke-warning" />
          </Actor>
        </Actor>

        <Actor shown={step === 1} x={128} y={194}>
          <rect width={304} height={34} rx={12} className="fill-card stroke-border" />
          <rect x={14} y={14} width={128} height={6} rx={3} className={LINE} />
          <rect x={148} y={10} width={1.5} height={14} className="fill-foreground" />
          <circle cx={285} cy={17} r={10} className="fill-primary" />
          <path
            d="M285 21.5V12.5M281 16.5L285 12.5L289 16.5"
            className="stroke-primary-foreground"
            strokeWidth={1.5}
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </Actor>

        <Actor shown={step === 3} x={248} y={120}>
          <path d="M-44 0H44" className="stroke-2 stroke-border" strokeDasharray="4 5" />
          <Badge icon={HammerIcon} />
        </Actor>
        <Actor shown={step === 3} x={300} y={46}>
          <CodeWindow />
        </Actor>
      </svg>
    </div>
  );
}

function Actor(props: {
  readonly shown: boolean;
  readonly x: number;
  readonly y: number;
  readonly children: ReactNode;
}) {
  return (
    <g
      className={cn(
        "transition-[transform,opacity] duration-400 ease-drawer motion-reduce:transition-none",
        !props.shown && "opacity-0",
      )}
      style={{ transform: `translate(${props.x}px, ${props.y}px)` }}
    >
      {props.children}
    </g>
  );
}

function Badge({ icon: Icon }: { readonly icon: LucideIcon }) {
  return (
    <>
      <circle r={17} className="fill-primary" />
      <Icon x={-8} y={-8} size={16} className="text-primary-foreground" />
    </>
  );
}

function PageSheet({ children }: { readonly children: ReactNode }) {
  return (
    <>
      <rect {...PAGE} rx={6} className="fill-card stroke-border" />
      <circle cx={17} cy={14} r={3.5} className={LINE} />
      <rect x={92} y={12} width={14} height={4} rx={2} className={SOFT} />
      <rect x={112} y={12} width={14} height={4} rx={2} className={SOFT} />
      {children}
    </>
  );
}

function HeroPage() {
  return (
    <PageSheet>
      <rect x={14} y={34} width={96} height={9} rx={3} className={LINE} />
      <rect x={14} y={48} width={70} height={9} rx={3} className={LINE} />
      <rect x={14} y={65} width={84} height={4} rx={2} className={SOFT} />
      <rect x={14} y={80} width={44} height={14} rx={4} className="fill-primary" />
      <rect x={14} y={106} width={112} height={48} rx={5} className={SOFT} />
    </PageSheet>
  );
}

function SplitPage() {
  return (
    <PageSheet>
      <rect x={14} y={32} width={50} height={122} rx={5} className={SOFT} />
      <rect x={74} y={52} width={52} height={9} rx={3} className={LINE} />
      <rect x={74} y={66} width={38} height={9} rx={3} className={LINE} />
      <rect x={74} y={84} width={50} height={4} rx={2} className={SOFT} />
      <rect x={74} y={92} width={42} height={4} rx={2} className={SOFT} />
      <rect x={74} y={106} width={38} height={14} rx={7} className="fill-primary" />
    </PageSheet>
  );
}

function CardsPage() {
  return (
    <PageSheet>
      <rect x={30} y={36} width={80} height={9} rx={3} className={LINE} />
      <rect x={42} y={52} width={56} height={4} rx={2} className={SOFT} />
      <rect x={50} y={66} width={40} height={14} rx={4} className="fill-primary" />
      {[14, 53, 92].map((x) => (
        <rect key={x} x={x} y={94} width={34} height={60} rx={5} className={SOFT} />
      ))}
    </PageSheet>
  );
}

function AppWindow() {
  return (
    <>
      <rect width={190} height={140} rx={9} className="fill-card stroke-border" />
      <path d="M0 24H190" className="stroke-border" />
      {[13, 23, 33].map((x) => (
        <circle key={x} cx={x} cy={12} r={3} className={LINE} />
      ))}
      <rect x={48} y={7} width={94} height={10} rx={5} className={SOFT} />
      <rect x={14} y={40} width={96} height={9} rx={3} className={LINE} />
      <rect x={14} y={54} width={66} height={9} rx={3} className={LINE} />
      <rect x={14} y={70} width={44} height={14} rx={4} className="fill-primary" />
      <rect x={14} y={96} width={162} height={30} rx={5} className={SOFT} />
    </>
  );
}

/** Top and left edge, width, and whether the line is new. */
const CODE_LINES = [
  [34, 14, 64, false],
  [49, 24, 92, false],
  [64, 34, 110, true],
  [79, 34, 78, true],
  [94, 34, 124, true],
  [109, 24, 58, false],
  [124, 14, 40, false],
] as const;

function CodeWindow() {
  return (
    <>
      <rect width={212} height={148} rx={9} className="fill-card stroke-border" />
      <path d="M0 24H212" className="stroke-border" />
      <rect x={14} y={9} width={58} height={6} rx={3} className={LINE} />
      {CODE_LINES.map(([y, x, width, added]) => (
        <g key={y} transform={`translate(0 ${y})`}>
          {added ? <rect x={1} y={-4} width={210} height={15} className="fill-success/12" /> : null}
          <rect
            x={x}
            width={width}
            height={6}
            rx={3}
            className={added ? "fill-success/70" : LINE}
          />
        </g>
      ))}
      <g transform="translate(208 144)">
        <circle r={13} className="fill-success" />
        <CheckIcon x={-7} y={-7} size={14} strokeWidth={3} className="text-white" />
      </g>
    </>
  );
}
