import { ArrowRight, Check, CircleHelp } from "lucide-react";
import Link from "next/link";
import type { ComponentProps, ReactNode } from "react";
import { CodePanel, Copy } from "./copy";
import { Icon } from "./icons";
import { ScrollRegion } from "./scroll-region";
import { Tab, Tabs } from "./tabs";

type Children = { children: ReactNode };

function Callout({
  children,
  title,
  icon = "file",
  href,
  action,
}: Children & {
  title: string;
  icon?: string;
  href?: string;
  action?: string;
}) {
  return (
    <div className="callout">
      <span className="callout-icon">
        <Icon name={icon} size={29} />
      </span>
      <div>
        <strong>{title}</strong>
        <div className="callout-body">{children}</div>
      </div>
      {href && action && (
        <Link className="callout-action" href={href} scroll={false}>
          {action}
          <ArrowRight aria-hidden="true" size={19} />
        </Link>
      )}
    </div>
  );
}

function LinkCard({
  title,
  description,
  href,
  icon = "file",
}: {
  title: string;
  description: string;
  href: string;
  icon?: string;
}) {
  return (
    <Link className="link-card" href={href} scroll={false}>
      <Icon name={icon} size={23} />
      <strong>{title}</strong>
      <span>{description}</span>
      <ArrowRight aria-hidden="true" size={20} />
    </Link>
  );
}

function Command({ command }: { command: string }) {
  const install = "npm install -g @getctxflow/cli";
  return (
    <div className="command">
      <ScrollRegion label="Shell command" className="code-scroll">
        <pre>
          <code>
            <span aria-hidden="true" className="prompt">
              $
            </span>{" "}
            {command === install ? (
              <>
                <span className="command-verb">npm install</span>{" "}
                <span className="command-flag">-g</span>
                {" @getctxflow/cli"}
              </>
            ) : (
              command
            )}
          </code>
        </pre>
      </ScrollRegion>
      <Copy value={command} />
    </div>
  );
}

function CodeBlock({ children, ...props }: ComponentProps<"pre">) {
  return <CodePanel {...props}>{children}</CodePanel>;
}

function Table({ children, ...props }: ComponentProps<"table">) {
  return (
    <ScrollRegion className="table-scroll" label="Scrollable table">
      <table {...props}>{children}</table>
    </ScrollRegion>
  );
}

function IntegrationStatus({ label }: { label: string }) {
  return (
    <span className="status-chip">
      {label.startsWith("Preview") ? (
        <CircleHelp aria-hidden="true" size={17} />
      ) : (
        <Check aria-hidden="true" size={17} />
      )}
      {label}
    </span>
  );
}

function FeatureList({
  local,
  storage,
  privacy,
  license,
}: {
  local: string;
  storage: string;
  privacy: string;
  license: string;
}) {
  const features = [
    ["laptop", local],
    ["database", storage],
    ["shield", privacy],
    ["variables", license],
  ];
  return (
    <ul className="feature-list" aria-label="CtxFlow features">
      {features.map(([icon, name]) => (
        <li key={name}>
          <Icon name={icon} size={23} />
          {name}
        </li>
      ))}
    </ul>
  );
}

function Steps({ children }: Children) {
  return <ol className="steps">{children}</ol>;
}
function Step({ children }: Children) {
  return <li>{children}</li>;
}
function FileTree({ children }: Children) {
  return (
    <ScrollRegion className="text-block" label="File tree">
      <pre>{children}</pre>
    </ScrollRegion>
  );
}
function TerminalOutput({ children }: Children) {
  return (
    <ScrollRegion className="text-block" label="Terminal output">
      <pre>{children}</pre>
    </ScrollRegion>
  );
}

function DocumentationLink({ href, ...props }: ComponentProps<"a">) {
  if (href?.startsWith("/") && !href.startsWith("//")) {
    return <Link {...props} href={href} scroll={false} />;
  }
  return <a {...props} href={href} />;
}

export const mdxComponents = {
  a: DocumentationLink,
  Callout,
  CodeBlock,
  CodeTabs: Tabs,
  Steps,
  Step,
  Tabs,
  Tab,
  LinkCard,
  IntegrationStatus,
  CompatibilityTable: Table,
  FileTree,
  Command,
  TerminalOutput,
  FeatureList,
  pre: CodeBlock,
  table: Table,
};
