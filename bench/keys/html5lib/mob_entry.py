# MobBench task html5lib: the function Mob's gate calls for each recorded
# input [op, html, options]. Every op records the parse errors too, so a
# change cannot drop or move an error without being refused.
#   tree:     parse a document (etree) and print the tree in html5lib-tests' format
#   fragment: parse a fragment inside a container element, same format
#   serialize: parse, then serialize with the given serializer options
#   dom:      parse with the minidom tree builder and walk it back to HTML
#   stream:   parse from a file-like object that cannot seek (bytes as Latin-1)
#   module:   html5lib.parse / parseFragment with the dom builder
#   walk:     the tree walker's pretty printer (treewalkers.pprint)
#   encode:   serialize to bytes in a given encoding (unencodable characters
#             become character references)
#   builders: the etree and dom tree builders' own printers (testSerializer,
#             tostring) for a document or fragment
#   bytes:    parse bytes (the input's code points, as Latin-1) with encoding
#             sniffing; records the detected encoding
import io
import warnings

import html5lib
from html5lib import treebuilders, treewalkers
from html5lib.serializer import HTMLSerializer

warnings.simplefilter("ignore")


def errors(parser):
    return [[list(pos), code, sorted((k, str(v)) for k, v in (data or {}).items())] for pos, code, data in parser.errors]


def xml_of(node):
    try:  # minidom itself refuses some trees (a comment containing "--")
        return node.toxml()
    except Exception as error:  # noqa: BLE001
        return f"toxml: {type(error).__name__}: {error}"


def run(op, html, options=None):
    options = options or {}
    if op == "tree":
        parser = html5lib.HTMLParser(tree=treebuilders.getTreeBuilder("etree"), namespaceHTMLElements=options.get("namespace", True))
        document = parser.parse(html, scripting=options.get("scripting", False))
        return [parser.tree.testSerializer(document), errors(parser)]
    if op == "fragment":
        parser = html5lib.HTMLParser(tree=treebuilders.getTreeBuilder("etree"))
        fragment = parser.parseFragment(html, container=options.get("container", "div"))
        return [parser.tree.testSerializer(fragment), errors(parser)]
    if op == "serialize":
        parser = html5lib.HTMLParser(tree=treebuilders.getTreeBuilder("etree"))
        document = parser.parse(html)
        walker = treewalkers.getTreeWalker("etree")
        out = HTMLSerializer(**options).render(walker(document))
        return [out, errors(parser)]
    if op == "dom":
        parser = html5lib.HTMLParser(tree=treebuilders.getTreeBuilder("dom"))
        document = parser.parse(html)
        walker = treewalkers.getTreeWalker("dom")
        html_out = HTMLSerializer(omit_optional_tags=False).render(walker(document))
        return [html_out, xml_of(document), errors(parser)]
    if op == "bytes":
        parser = html5lib.HTMLParser(tree=treebuilders.getTreeBuilder("etree"))
        document = parser.parse(html.encode("latin-1"), **({"transport_encoding": options["transport"]} if "transport" in options else {}))
        return [parser.tree.testSerializer(document), parser.documentEncoding, errors(parser)]
    if op == "stream":
        class Reader:
            def __init__(self, data):
                self.data = io.BytesIO(data)

            def read(self, n=-1):
                return self.data.read(min(n, 7) if n and n > 0 else n)

        parser = html5lib.HTMLParser(tree=treebuilders.getTreeBuilder("etree"))
        document = parser.parse(Reader(html.encode("latin-1")), **({"likely_encoding": options["likely"]} if "likely" in options else {}))
        return [parser.tree.testSerializer(document), parser.documentEncoding, errors(parser)]
    if op == "module":
        if options.get("fragment"):
            fragment = html5lib.parseFragment(html, container=options.get("container", "div"), treebuilder="dom")
            return xml_of(fragment)
        return xml_of(html5lib.parse(html, treebuilder="dom", namespaceHTMLElements=False))
    if op == "walk":
        document = html5lib.parse(html, treebuilder=options.get("builder", "etree"))
        return treewalkers.pprint(treewalkers.getTreeWalker(options.get("builder", "etree"))(document))
    if op == "encode":
        document = html5lib.parse(html)
        out = HTMLSerializer(**options.get("serializer", {})).render(treewalkers.getTreeWalker("etree")(document), options["encoding"])
        return [out.decode("latin-1"), html5lib.serialize(document, omit_optional_tags=False)]
    if op == "builders":
        from xml.etree import ElementTree
        from html5lib.treebuilders import etree as etree_builders
        etree_module = etree_builders.getETreeModule(ElementTree)
        out = []
        for name in ("etree", "dom"):
            parser = html5lib.HTMLParser(tree=treebuilders.getTreeBuilder(name), namespaceHTMLElements=options.get("namespace", True))
            tree = parser.parseFragment(html, container=options["container"]) if options.get("container") else parser.parse(html)
            out.append(parser.tree.testSerializer(tree))
            if name == "etree":
                out.append(etree_module.tostring(tree))
            out.append(errors(parser))
        return out
    raise ValueError(f"unknown op {op}")
