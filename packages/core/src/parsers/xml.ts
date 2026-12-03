import {
  XmlElement as LibraryElement,
  parseXml,
  XmlDocumentType,
  XmlError,
  XmlText,
} from "@rgrove/parse-xml";
import type { ParseError } from "./result.js";

// The only module that imports @rgrove/parse-xml (ADR-0006). Swapping or vendoring the library
// means changing this file alone: nothing it returns is a library type.

/** An XML element: name, attributes, child elements and its own text. Read-only. */
export interface XmlElement {
  readonly name: string;
  /** A Map, so hostile attribute names such as `__proto__` are plain keys. */
  readonly attributes: ReadonlyMap<string, string>;
  /** Child elements in document order. Comments and processing instructions are dropped. */
  readonly children: readonly XmlElement[];
  /** The element's own text with CDATA merged in, excluding text inside child elements. */
  readonly text: string;
}

export type XmlResult =
  | { readonly ok: true; readonly root: XmlElement }
  | { readonly ok: false; readonly error: ParseError };

/**
 * Parses an untrusted XML document.
 *
 * - Any DOCTYPE is rejected, which removes the DTD attack surface (ADR-0006). The library never
 *   loads external DTDs or expands custom entities anyway; a reference to one is a syntax error.
 * - Elements nested deeper than 256 are a syntax error, so neither the library nor this
 *   module's recursion can exhaust the stack.
 * - Errors carry the line and column but not the library's excerpt of the input, which could be
 *   failure output.
 */
export function parseXmlDocument(text: string): XmlResult {
  let document: ReturnType<typeof parseXml>;
  try {
    document = parseXml(text, { preserveDocumentType: true, maxElementDepth: 256 });
  } catch (error) {
    if (!(error instanceof XmlError)) throw error;
    const message = error.message.replace(/ \(line \d+, column \d+\)\n[\s\S]*$/, "");
    return {
      ok: false,
      error: { kind: "syntax", message, line: error.line, column: error.column },
    };
  }

  if (document.children.some((node) => node instanceof XmlDocumentType)) {
    return { ok: false, error: { kind: "doctype" } };
  }
  // The library rejects a document without a root element, so this is a bug if it happens.
  const root = document.root;
  if (root === null) throw new Error("parse-xml returned a document without a root element");
  return { ok: true, root: toElement(root) };
}

function toElement(element: LibraryElement): XmlElement {
  const children: XmlElement[] = [];
  let text = "";
  for (const child of element.children) {
    if (child instanceof LibraryElement) children.push(toElement(child));
    else if (child instanceof XmlText) text += child.text;
  }
  return {
    name: element.name,
    attributes: new Map(Object.entries(element.attributes)),
    children,
    text,
  };
}
