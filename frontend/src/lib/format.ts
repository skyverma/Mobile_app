export function inr(value: number) {
  return new Intl.NumberFormat("en-IN", {
    style: "currency",
    currency: "INR",
    maximumFractionDigits: 0,
  }).format(value);
}

export function prettyDate(value: string) {
  const [year, month, day] = value.slice(0, 10).split("-").map(Number);
  return new Date(year, month - 1, day).toLocaleDateString("en-IN", {
    day: "2-digit",
    month: "short",
    year: "numeric",
  });
}

export const statusLabel: Record<string, string> = {
  paid: "Paid",
  due: "Due soon",
  overdue: "Overdue",
  partial: "Partial",
  upcoming: "Upcoming",
  reminded: "Reminded",
  running: "Running",
  closed: "Closed",
};
