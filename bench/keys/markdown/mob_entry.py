# MobBench task markdown: the function Mob's gate calls for each recorded
# input [document, profile]. Each profile is a fixed set of extensions and
# options; a fresh Markdown instance is used every time, so no state carries
# over. The output is the HTML plus whatever the extensions expose (the table
# of contents, its tokens, the metadata).
import markdown

E = "markdown.extensions."
# "extra" loads its parts by short name, which needs the package's installed
# metadata; a source tree has none, so its parts are named in full instead.
EXTRA = [E + name for name in ("abbr", "attr_list", "def_list", "fenced_code", "footnotes", "md_in_html", "tables")]
PROFILES = {
    "plain": dict(),
    "extra": dict(extensions=EXTRA),
    "docs": dict(
        extensions=[E + "toc", E + "admonition", E + "sane_lists", E + "smarty", E + "meta", E + "wikilinks", E + "codehilite", E + "fenced_code", E + "tables", E + "attr_list", E + "def_list"],
        extension_configs={E + "codehilite": {"use_pygments": False}, E + "toc": {"permalink": True, "baselevel": 2}},
    ),
    "html": dict(extensions=EXTRA + [E + "toc", E + "nl2br", E + "legacy_em", E + "legacy_attrs"], output_format="html", tab_length=2),
    "smart": dict(extensions=[E + "smarty", E + "abbr", E + "footnotes"], extension_configs={E + "smarty": {"smart_angled_quotes": True}, E + "footnotes": {"UNIQUE_IDS": True, "BACKLINK_TEXT": "back"}}),
}


def run(document, profile):
    md = markdown.Markdown(**PROFILES[profile])
    html = md.convert(document)
    extra = {}
    if hasattr(md, "toc"):
        extra["toc"] = md.toc
        extra["toc_tokens"] = md.toc_tokens
    if hasattr(md, "Meta"):
        extra["meta"] = md.Meta
    return [html, extra] if extra else html
