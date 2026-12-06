import { statusLabel } from "../lib/format";

const tones: Record<string, string> = {
  paid: "bg-trinity-green/15 text-[#1e8f5a]",
  due: "bg-trinity-yellow/30 text-[#8a5a00]",
  overdue: "bg-red-100 text-red-700",
  partial: "bg-trinity-blue/15 text-[#1d5fa8]",
  upcoming: "bg-black/5 text-trinity-muted",
  reminded: "bg-trinity-yellow/20 text-[#8a5a00]",
  running: "bg-trinity-blue/15 text-[#1d5fa8]",
  closed: "bg-trinity-green/15 text-[#1e8f5a]",
};

export function StatusPill({ status }: { status: string }) {
  return (
    <span className={`inline-flex rounded-full px-2.5 py-1 text-xs font-semibold ${tones[status] ?? tones.upcoming}`}>
      {statusLabel[status] ?? status}
    </span>
  );
}
