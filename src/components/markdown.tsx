import Link from "next/link";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { driveFileId } from "@/lib/links";

type HastNode = { type: string; tagName?: string; properties?: Record<string, unknown>; children?: HastNode[] };

/** Number checklist boxes in document order, so a click maps back to the right line. */
function rehypeNumberCheckboxes() {
  return (tree: HastNode) => {
    let i = 0;
    const walk = (n: HastNode) => {
      if (n.type === "element" && n.tagName === "input" && n.properties?.type === "checkbox") n.properties.dataIndex = i++;
      n.children?.forEach(walk);
    };
    walk(tree);
  };
}

type MdNode = { type: string; value?: string; url?: string; children?: MdNode[] };
const REF = /\b([TDEGC])-(\d+)\b|\n/g;
const HREF: Record<string, string> = { T: "/tasks/", E: "/timeline/", G: "/goals/", C: "/contacts/", D: "/decisions#D-" };

/**
 * T-12, D-3, E-4, G-2 and C-5 become links, and a single line break stays a line
 * break (Markdown would join the lines). Code and existing links are left alone.
 * An image with a Drive link loads through the app, and a click opens it in Drive.
 */
export function remarkRefsAndBreaks() {
  return (tree: MdNode) => {
    const walk = (n: MdNode) => {
      if (!n.children || n.type === "link") return;
      n.children = n.children.flatMap((c) => {
        const fileId = c.type === "image" && driveFileId(c.url ?? "");
        if (fileId) return [{ type: "link", url: c.url, children: [{ ...c, url: `/api/drive/image/${fileId}` }] }];
        if (c.type !== "text") {
          walk(c);
          return [c];
        }
        const text = c.value ?? "";
        const out: MdNode[] = [];
        let last = 0;
        for (const m of text.matchAll(REF)) {
          if (m.index > last) out.push({ type: "text", value: text.slice(last, m.index) });
          out.push(m[0] === "\n" ? { type: "break" } : { type: "link", url: HREF[m[1]] + m[2], children: [{ type: "text", value: m[0] }] });
          last = m.index + m[0].length;
        }
        if (last < text.length) out.push({ type: "text", value: text.slice(last) });
        return out;
      });
    };
    walk(tree);
  };
}

/**
 * Markdown with GitHub extras. Pass `onToggle` (from a client component) to make
 * checklist boxes clickable; it receives the item's 0-based index in the text.
 */
export function Markdown({ children, className = "", onToggle }: { children: string; className?: string; onToggle?: (index: number) => void }) {
  return (
    <div className={`prose-hq ${className}`}>
      <ReactMarkdown
        remarkPlugins={[remarkGfm, remarkRefsAndBreaks]}
        rehypePlugins={[rehypeNumberCheckboxes]}
        components={{
          a: ({ href, children }) => (href?.startsWith("/") ? <Link href={href}>{children}</Link> : <a href={href} target="_blank" rel="noreferrer">{children}</a>),
          // Only pictures served by this app load by themselves: a remote one tells its server who looked, and whatever the URL carries.
          img: ({ src, alt }) =>
            typeof src === "string" && src.startsWith("/api/drive/image/") ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={src} alt={alt ?? ""} />
            ) : (
              <a href={typeof src === "string" ? src : undefined} target="_blank" rel="noreferrer">{alt || String(src ?? "")}</a>
            ),
          input: ({ type, checked, ...rest }) => {
            if (type !== "checkbox") return <input type={type} />;
            const index = Number((rest as Record<string, unknown>)["data-index"]);
            return (
              <input
                type="checkbox"
                checked={!!checked}
                disabled={!onToggle}
                onChange={() => onToggle?.(index)}
                onClick={(e) => e.stopPropagation()}
                className="w-4 h-4 align-[-2px] accent-[var(--accent)] cursor-pointer disabled:cursor-default"
              />
            );
          },
          li: ({ children, className: cls }) => (
            <li className={cls?.includes("task-list-item") ? "list-none -ml-5 flex items-start gap-2 [&>input]:mt-1" : undefined}>{children}</li>
          ),
        }}
      >
        {children}
      </ReactMarkdown>
    </div>
  );
}
