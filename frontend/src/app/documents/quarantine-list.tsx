import { Badge } from "@/components/ui/badge";
import { Card } from "@/components/ui/card";
import { EmptyList } from "@/components/ui/empty-list";
import { Entry } from "@/components/ui/entry";
import { ListLoading } from "@/components/ui/list-loading";
import { Passage } from "@/components/ui/passage";
import { FAILURE_REASON_LABEL, type QuarantineItem } from "@/lib/documents";
import { formatDate } from "@/lib/utils";
import { relation } from "../memory/proof";

/**
 * What the AI claimed and could not prove, kept with the reason. The words it offered are shown,
 * never a count of them, and never marked: that they were not found is the whole point.
 */
export function QuarantineList({ items, titleOf }: {
  items: QuarantineItem[] | null;
  titleOf: (documentId: string | null) => string | undefined;
}) {
  if (items === null) return <ListLoading what="what was left out" />;
  if (items.length === 0) {
    return (
      <EmptyList title="Nothing was left out">
        Every connection the AI found in the documents you can read came with words that are really there. Any
        that do not are kept here, with the reason.
      </EmptyList>
    );
  }

  return (
    <Card>
      <ul className="divide-y divide-border">
        {items.map((item) => {
          const title = titleOf(item.document_id);
          return (
            <li key={item.id}>
              <Entry
                margin={
                  <>
                    <span>{formatDate(item.created_at)}</span>
                    {title && <span className="max-w-full break-words">{title}</span>}
                  </>
                }
              >
                {/* A part of a document that could not be read at all makes no claim. */}
                {item.source && (
                  <p className="font-semibold break-words text-foreground">{item.source} {relation(item.relation)} {item.target}</p>
                )}
                <Badge tone="warning" className="mt-1 whitespace-normal">
                  {item.reason === "extraction_error" ? "Part of this document could not be read" : FAILURE_REASON_LABEL[item.reason] ?? item.reason}
                </Badge>
                {item.quote && (
                  <Passage verified={false} quote={item.quote} source="The words the AI gave as proof" className="mt-3 max-w-prose" />
                )}
                {item.reason === "extraction_error" ? (
                  <>
                    <p className="mt-3 text-sm text-muted-foreground">The AI gave no usable answer. Choose “Read again” on the document to try once more.</p>
                    {item.detail && (
                      <details className="mt-2 text-xs text-muted-foreground">
                        <summary className="w-fit cursor-pointer py-1 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus">What came back</summary>
                        <p className="mt-1 break-words">{item.detail}</p>
                      </details>
                    )}
                  </>
                ) : item.detail && <p className="mt-3 text-sm break-words text-muted-foreground">{item.detail}</p>}
                <p className="mt-3 text-xs break-words text-muted-foreground">
                  Read by {item.provider} {item.extractor_model}{item.source && `, which was ${Math.round(item.confidence * 100)}% sure`}.
                </p>
              </Entry>
            </li>
          );
        })}
      </ul>
    </Card>
  );
}
