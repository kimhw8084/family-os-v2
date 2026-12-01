import { ActionCalendar } from "@/components/action-calendar";

export const dynamic = "force-dynamic";

export default function CalendarPage() {
  return <>
    <div className="page-heading"><div><div className="eyebrow">Household planning</div><h1>Calendar</h1><p>View accessible obligations by date, type, source, and owner. Unknown or conflicting timing remains explicit.</p></div></div>
    <ActionCalendar />
  </>;
}
