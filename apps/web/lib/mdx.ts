import GithubSlugger from "github-slugger";
import type { Root } from "mdast";
import { toString as nodeText } from "mdast-util-to-string";

export function remarkDocumentation() {
  return (tree: Root) => {
    const slugger = new GithubSlugger();
    for (const node of tree.children) {
      if (node.type === "heading" && node.depth >= 2 && node.depth <= 4) {
        node.data = {
          ...node.data,
          hProperties: { id: slugger.slug(nodeText(node)) },
        };
      }
      if (node.type === "code") {
        node.data = {
          ...node.data,
          hProperties: {
            "data-source": node.value,
            "data-file": node.meta ?? undefined,
          },
        };
      }
    }
  };
}
