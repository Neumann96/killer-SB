import { BroadcastsPage } from "@/components/broadcasts-page";
export const metadata = { title: "Рассылки — flowbot" };
export default async function Page({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const params = await searchParams;
  return (
    <BroadcastsPage
      selectedId={
        typeof params.broadcast === "string" ? params.broadcast : undefined
      }
      editing={params.edit === "1"}
    />
  );
}
