import type { PartDef } from '../../lib/lab/catalog';

/** A pre-rendered view of the same model used on the bench. The card supplies its accessible name. */
export function PartIcon({ def }: { def: PartDef }) {
  return (
    <img
      className="lab-icon"
      src={`${import.meta.env.BASE_URL}lab-parts/${def.id}.webp`}
      alt=""
      width={192}
      height={144}
      draggable={false}
      loading="lazy"
      decoding="async"
    />
  );
}
