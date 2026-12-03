# MobBench task pygments: the function Mob's gate calls for each recorded
# input [op, lexer, code, options].
#   tokens: every token the lexer produces, with its type
#   html:   highlight() with HtmlFormatter and the given options
#   term:   highlight() with Terminal256Formatter
#   latex:  highlight() with LatexFormatter
#   styles: the CSS HtmlFormatter makes for a style (code is the CSS prefix)
#   meta:   a lexer class's description (name, aliases, file patterns, …)
#   analyse: how strongly each lexer in options["lexers"] claims the code
#   lookup: get_lexer_for_filename / get_lexer_for_mimetype (code is the name)
#   embed:  LaTeX output with LaTeX escapes (|…|) inside the code
#   token:  token types by name: subtype test, copies, parents
#   util:   modelines, the filter list, and Pygments' small helpers
import copy
import hashlib
from pygments import highlight, unistring, util
from pygments.filter import simplefilter
from pygments.filters import get_all_filters
from pygments.formatters.latex import LatexEmbeddedLexer
from pygments.modeline import get_filetype_from_buffer
from pygments.token import Name, is_token_subtype, string_to_tokentype
from pygments.formatters import HtmlFormatter, LatexFormatter, Terminal256Formatter, TerminalTrueColorFormatter, get_formatter_by_name, get_formatter_for_filename
from pygments.lexers import find_lexer_class_by_name, get_lexer_by_name, get_lexer_for_filename, get_lexer_for_mimetype
from pygments.styles import get_style_by_name


@simplefilter
def shout(self, lexer, stream, options):
    for ttype, value in stream:
        yield ttype, value.upper() if ttype in Name else value


def run(op, lexer, code, options=None):
    options = options or {}
    if op == "meta":
        cls = find_lexer_class_by_name(lexer)
        meta = {key: getattr(cls, key, None) for key in ("name", "aliases", "filenames", "alias_filenames", "mimetypes", "url", "version_added", "priority", "flags", "_example")}
        meta["repr"] = [repr(cls()), repr(cls(stripall=True, tabsize=2))]
        meta["headline"] = util.docstring_headline(cls)
        return meta
    if op == "token":
        a, b = string_to_tokentype(lexer), string_to_tokentype(code)
        return [str(a), str(b), is_token_subtype(a, b), b in a, copy.copy(a) is a, copy.deepcopy(b) is b, [str(t) for t in a.split()]]
    if op == "util":
        if lexer == "modeline":
            return get_filetype_from_buffer(code, **options)
        if lexer == "filters":
            return sorted(get_all_filters())
        if lexer == "lines":
            return [util.format_lines("x", code.split(), raw=options.get("raw", False), indent_level=options.get("indent", 0)), list(util.duplicates_removed(code, options.get("seen", ())))]
        cats = code.split()
        return [hashlib.sha256(unistring.allexcept(*cats).encode("utf-8", "surrogatepass")).hexdigest(), hashlib.sha256(unistring.combine(*cats).encode("utf-8", "surrogatepass")).hexdigest()]
    if op == "analyse":
        return [find_lexer_class_by_name(name).analyse_text(code) for name in options["lexers"]]
    if op == "lookup":
        if lexer == "formatter":
            f = get_formatter_by_name(code) if "." not in code else get_formatter_for_filename(code)
            return [type(f).__name__, f.name]
        lx = get_lexer_for_filename(code) if lexer == "filename" else get_lexer_for_mimetype(code)
        return [type(lx).__name__, lx.name]
    if op == "style":
        style = get_style_by_name(lexer)
        return {"styles": {str(k): v for k, v in style.styles.items()}, "list": [[str(t), s] for t, s in style.list_styles()], "len": len(style), "has": [style.styles_token(t) for t in (Name, Name.Builtin.Pseudo, string_to_tokentype("Token.Nope"))], "background": style.background_color, "highlight": style.highlight_color, "line_number": [style.line_number_color, style.line_number_background_color]}
    if op == "styles":
        return HtmlFormatter(style=lexer, **options).get_style_defs(code)
    lx = get_lexer_by_name(lexer, **options.get("lexer", {}))
    for name, filter_options in options.get("filters", []):
        lx.add_filter(shout(**filter_options) if name == "shout" else name, **({} if name == "shout" else filter_options))
    if op == "embed":
        lx = LatexEmbeddedLexer("|", "|", lx)
        return highlight(code, lx, LatexFormatter(escapeinside="||", **options.get("formatter", {})))
    # options["bytes"]: the code is given to the lexer as UTF-8 (or Latin-1) bytes.
    text = code.encode(options["bytes"], "replace") if options.get("bytes") else code
    if op == "tokens":
        return [[str(kind), t] for kind, t in lx.get_tokens(text)]
    formatter = {"html": HtmlFormatter, "term": Terminal256Formatter, "truecolor": TerminalTrueColorFormatter, "latex": LatexFormatter}[op](**options.get("formatter", {}))
    out = highlight(text, lx, formatter)
    return out.decode("latin-1") if isinstance(out, bytes) else out
