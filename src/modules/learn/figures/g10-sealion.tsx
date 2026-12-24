"use client";

import { MODELS } from "@/modules/learn/figures/data";
import { FigureFrame } from "@/modules/learn/figures/figure-frame";
import { LINEAGE, fmtB } from "@/modules/learn/lib/catalog";

/** The SEA-LION models in the snapshot: base, method and size, and nothing ranked (lesson G10). */
export default function G10Sealion() {
  const rows = LINEAGE.map((l) => ({ ...l, m: MODELS.find((m) => m.id === l.id) })).filter((r) => r.m);
  return (
    <FigureFrame
      id="g10-sealion"
      title="One family, several bases"
      tag="Schematic"
      caption="Six models in the snapshot are the same project — AI Singapore's SEA-LION — built on open bases from four families by three kinds of method. The figure lists each one's base, method and size; it does not rank them."
    >
      <div className="overflow-x-auto">
        <table className="w-full min-w-[640px] border-collapse text-left text-[12.5px]" data-testid="lineage">
          <thead>
            <tr className="border-b border-border text-[11.5px] text-ink-soft">
              <th className="py-1.5 pr-3 font-semibold">model</th>
              <th className="py-1.5 pr-3 font-semibold">built on</th>
              <th className="py-1.5 pr-3 font-semibold">how</th>
              <th className="py-1.5 font-semibold">size</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.id} className="border-b border-hairline align-top">
                <td className="py-2 pr-3 font-medium text-ink">{r.m?.name}</td>
                <td className="py-2 pr-3 text-ink-soft">{r.base}</td>
                <td className="py-2 pr-3 text-ink-soft">{r.method}</td>
                <td className="whitespace-nowrap py-2 font-mono text-[11.5px] text-ink-soft">
                  {fmtB(r.m?.params_b)} total · {fmtB(r.m?.active_b)} active
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="mt-3 text-[12px] leading-5 text-ink-soft">A newer or larger model is not automatically the better choice for one language and one task: the table says how each was made, not how well.</p>
    </FigureFrame>
  );
}
