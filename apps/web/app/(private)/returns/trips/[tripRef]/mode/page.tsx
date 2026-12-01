import { ReturnMode } from "@/components/purchases/return-trip-workspace";

export const dynamic = "force-dynamic";

export default async function ReturnModePage(props: {
  params: Promise<{ tripRef: string }>;
  searchParams: Promise<{ packageRef?: string | string[] }>;
}) {
  const [{ tripRef }, query] = await Promise.all([props.params, props.searchParams]);
  const packageRef = typeof query.packageRef === "string" ? query.packageRef : null;
  return <ReturnMode tripRef={tripRef} packageRef={packageRef} />;
}
