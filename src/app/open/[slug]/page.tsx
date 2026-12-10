import { notFound } from "next/navigation";
import { z } from "zod";
import { PublishedPaper, PublishedResult } from "@/components/published-ticket";
import { publishedTicket } from "@/server/publication-service";

export const dynamic = "force-dynamic";
export const metadata = {
  title: "Open Record | ColdFeet",
  robots: { index: false, follow: false },
};

export default async function OpenRecordPage({
  params,
}: {
  params: Promise<{ slug: string }>;
}) {
  const slug = z.uuid().safeParse((await params).slug);
  if (!slug.success) notFound();
  const ticket = await publishedTicket(slug.data);
  if (!ticket) notFound();
  return (
    <main className="shell ticket-page" id="main">
      <h1 className="section-heading mx-auto mb-4 max-w-[600px]">
        Open Record
      </h1>
      <PublishedPaper ticket={ticket} revealed>
        <PublishedResult
          ticket={ticket}
          heading={<h3 className="section-heading">Market result</h3>}
        />
      </PublishedPaper>
    </main>
  );
}
