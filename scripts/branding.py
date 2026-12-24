"""Label the staged browser before signing. Keep upstream services and notices."""
import hashlib
import mmap
import pathlib
import plistlib
import re
import struct
import sys

# Chromium DataPack v5. Only the *.lproj/locale.pak strings are candidates.
# Keep opaque payloads as bytes. Even a UTF-8 pack contains compressed data.
HEADER = struct.Struct("<IIHH")
ENTRY = struct.Struct("<HI")
ALIAS = struct.Struct("<HH")


def unpack(data):
    if len(data) < HEADER.size:
        raise ValueError("Truncated locale pack")
    version, encoding, count, aliases = HEADER.unpack_from(data)
    table = HEADER.size + ENTRY.size * (count + 1)
    start = table + ALIAS.size * aliases
    if (version, encoding) != (5, 1) or start > len(data):
        raise ValueError("Expected a UTF-8 Chromium v5 locale pack")
    entries = list(ENTRY.iter_unpack(data[HEADER.size:table]))
    if entries[0][1] != start or entries[-1] != (0, len(data)):
        raise ValueError("Invalid locale pack bounds")
    records = {}
    previous = 0
    for (key, offset), (_, end) in zip(entries, entries[1:]):
        if key <= previous or end < offset:
            raise ValueError("Invalid locale resource index")
        records[key] = data[offset:end]
        previous = key
    previous = 0
    for key, index in ALIAS.iter_unpack(data[table:start]):
        if key <= previous or key in records or index >= count:
            raise ValueError("Invalid locale alias index")
        records[key] = records[entries[index][0]]
        previous = key
    return records


def pack(records):
    # Equal strings can serve different purposes. Rebuild aliases after
    # translation so changing the app label never renames a service alias.
    indices, entries, aliases = {}, [], []
    for key, value in sorted(records.items()):
        if value in indices:
            aliases.append((key, indices[value]))
        else:
            indices[value] = len(entries)
            entries.append((key, value))
    offset = HEADER.size + (len(entries) + 1) * ENTRY.size + len(aliases) * ALIAS.size
    result = bytearray(HEADER.pack(5, 1, len(entries), len(aliases)))
    for key, value in entries:
        result.extend(ENTRY.pack(key, offset))
        offset += len(value)
    result.extend(ENTRY.pack(0, offset))
    for alias in aliases:
        result.extend(ALIAS.pack(*alias))
    for _, value in entries:
        result.extend(value)
    return bytes(result)


# Choose by English meaning, then use the same IDs for every language.
# Unknown contexts, mixed service messages, and legal notices stay upstream.
PRESERVE = re.compile(r"""
    Brave(?:\s+Browser)?[\s-]+(?:Software|Authors?|LLC|Inc|Ltd|Foundation|Beta|Dev|Canary|Nightly|Origin|
        Helper|Search|Ads?|Private\s+Ads|News|Rewards|Accounts?|VPN|AI|Leo|Sync|Shields|
        Translate|Talk|Wallet|Hosted|Services?|Servers?|Stats|Enterprise|Cast|Webstore|
        Web\s+(?:Store|Discovery)|Calendar|Maps|Sites|Forms|Cloud|Workspace|Docs?|Sheets?|
        Slides|Keep|Jamboard|Dino|Drawings|Root|Developers?|Team|Terms|Logo|Icon|Merch|
        Recap|API|Products?|Development|Apps\s+Script|Password\s+Manager\s+on\s+the\s+web)\b
    |Brave['’]s\s+(?:Servers?|Developers?|Terms|AI|Mission|Product|Web\s+Discovery)
    |\b(?:Copyright|Trademarks?|Licen[cs]e|Open\s+Source|Terms\s+of\s+Service|Privacy\s+Policy|
        Search\s+(?:with\s+Brave|Brave)|Support(?:ing)?\s+Brave|Feedback|Analytics|
        Reporting|Reports?|Sent\s+to|(?:Send|Sends|Sending|Upload|Share[ds]?|Sharing).{0,160}\b(?:to|with)\s+Brave|
        Help\s+(?:us\s+)?(?:make|improve)\s+Brave|Sign(?:ed)?\s+(?:in(?:\s+to|to)|out\s+of)\s+Brave|
        Ads?|Wallet|Zcash|Recovery\s+Phrase|Rewards|VPN|Crypto|BAT|Leo|Gemini|AI|
        iOS|Android|Phone|Mobile|Brave\.com|Funds|Conversation|Proxy|Private\s+Network)\b|©
""", re.IGNORECASE | re.VERBOSE)

PRODUCT = re.compile(r"""
    \b(?:About|Customize(?:\s+and\s+control)?|Personalize|Set|Make|Welcome\s+to|
        Open(?:\s+(?:in|with))?|Get\s+help\s+with|Close|Quit|Exit|Launch(?:ing)?|
        Relaunch(?:ing)?|Restart(?:ing)?|Install|Reinstall|Update|Upgrade|Updating|Uninstall|
        Use|Using|Allow|Give|Choosing|Keep|Recording\s+for|Access\s+for|Only[’']\s+for|
        Add(?:ed|ing)?\s+to|Add|Managing|Manages?|Start|Set\s+up|Making|
        Secondary\s+installation\s+of|Newer\s+version\s+of|Default\s+browser\s+to|
        Add-ons\s+(?:for|to)|Extensions\s+and\s+themes\s+for|Disabled\s+by|Add\s+search\s+engines\s+to|
        Import\s+(?:passwords\s+)?(?:from|into|to)|in|into|from|blocked\s+by|
        New|Default|You\s+and)\s+&?Brave\b
    |Brave(?:['’]s)?\s+&?(?:Browser|Apps?|History|Settings|Preferences|Profiles?|
        Password(?:s|\s+Manager)|Windows?|Private(?:\s+Window)?|Bookmarks?|Tabs?|Backgrounds|
        Extensions?|Menu|Shortcuts?|Toolbar|Updates?|Tips?|Data|Autofill|Safety|System\s+Information|
        Panels|Labs|Tooltip|Site\s+shortcuts|Error\s+pages|Session|Polic(?:y|ies)|Privacy\s+protections|
        Colors|Theme|Access|Needs|Blocked|Blocks|Prevents|Protects|Can|Can['’]t|Cannot|Couldn['’]t|
        Doesn['’]t|Does|Didn['’]t|Is|Isn['’]t|Will|Was|Has|Keeps?|Wants|Recommends|Opens?|
        Starts?|Restarts?|Closes?|Stores|Crashed|Preloads|Suggests|Removed|Found|Runs?|Running|
        Reset\s+(?:these\s+settings|it|them)|Restore[ds]\s+your\s+tabs|Regularly\s+checks|
        Frees\s+up\s+memory|Conserves\s+battery|Turns\s+off\s+JavaScript|Just\s+blocked|
        Uses\s+(?:a\s+secure\s+connection|your\s+microphone)|Upgrades\s+insecure\s+connections|
        Warns\s+you\s+about\s+unsafe|Thinks\s+you\s+don['’]t\s+want|Won['’]t\s+save|
        Tried\s+to\s+connect|Strongly\s+recommends|Failed\s+to\s+verify\s+this\s+installation|
        Simplified\s+this\s+page|Makes\s+PDFs|Lets\s+you\s+know\s+if\s+your\s+passwords|
        May\s+use\s+them\s+when\s+preloading|V8\s+engine|Sends\s+what\s+you\s+type|
        Asks\s+you\s+to\s+choose\s+your\s+default\s+search\s+engine)\b
    |Let\s+Brave\s+(?:remove\s+permissions|choose\s+when\s+sites|make\s+(?:it|them)\s+inactive)\b
    |(?:Setting\s+Brave\s+as\s+your\s+default\s+browser|Closes\s+Brave\s+when|
        Way\s+Brave\s+works|Secure\s+Brave\s+page|Stopping\s+Brave\s+from\s+safely\s+connecting|
        Use\s+this\s+shortcut\s+outside\s+of\s+Brave|Brave\s+features?\s+(?:or|and)\s+extensions?|
        Part\s+of\s+Brave,\s+type\s+its\s+shortcut|Powers\s+Brave\s+features|
        Makes\s+Brave\s+more\s+resistant|Brave\s+info\s+like\s+bookmarks|
        Allows\s+Brave\s+to\s+automatically\s+suggest)\b
    |(?:\$\d+\s*[-–—]|Your)\s+Brave$
""", re.IGNORECASE | re.VERBOSE)

# In search engine prompts "Brave" can mean the search provider. Only
# accept a message if every mention clearly describes the browser itself.
SEARCH_ENGINE = re.compile(r"\bsearch\s+engine\b", re.IGNORECASE)
SEARCH_BROWSER = re.compile(r"""
    \b(?:(?:outside\s+of|in)\s+Brave|Brave(?:['’]s)?\s+settings|Powers\s+Brave\s+features|
        Brave\s+(?:reset\s+it\s+to\s+its\s+original\s+default|asks\s+you\s+to\s+choose|
        sends\s+what\s+you\s+type|only\s+shows\s+suggestions))\b
""", re.IGNORECASE | re.VERBOSE)

# Bare labels can name a category, a domain resolver, or the search engine.
# Only disambiguate these aliases in the reviewed English resource pack.
REVIEWED_ENGLISH = "264e8a3030e0039c74b8139eeb99b4ce9658ec631afad54858f2c48ffcd6358d"
APP_ALIASES = {102, 103, 313, 925, 1002, 1126, 8890, 57559}
# Page Info and its local blocking controls. Use the existing short label
# for this feature. Do not relabel services, links or reporting destinations.
SHIELDS = {53453, 53455, 57408, 57410, 57435, 57483, 57493, 57494}

# Preserve markup, URL components, identifiers and the original placeholders.
# An ASCII boundary lets suffixes in Japanese and Korean follow the name.
PROTECTED = re.compile(r"""(<[^<>]*>|[\w+.-]+://[^\s<>"']*|Brave Browser\.app\b|"""
                       r"""--[\w-]+|\{[a-zA-Z_][\w.:-]*\})""")
NAME = re.compile(r"(?:(?<![a-zA-Z0-9_@./-])|(?<=\$\d)|(?<=[^\x00-\x7F]-))Brave(?: Browser)?"
                  r"(?![a-zA-Z0-9_]|\.[a-zA-Z]|-[a-z]|://)")


def preserve(text):
    if SEARCH_ENGINE.search(text) and NAME.search(SEARCH_BROWSER.sub("", text)):
        return True
    return bool(PRESERVE.search(text))


def product_ids(english):
    reviewed = hashlib.sha256(english).hexdigest() == REVIEWED_ENGLISH
    selected = SHIELDS.copy() if reviewed else set()
    for key, value in unpack(english).items():
        if b"Brave" not in value or b"\0" in value:
            continue
        if value in (b"Brave", b"Set Brave as default", b"Change back to Brave?"):
            if reviewed and key in APP_ALIASES:
                selected.add(key)
            continue
        try:
            text = PROTECTED.sub("", value.decode("utf-8"))
        except UnicodeDecodeError:
            continue
        if PRODUCT.search(text) and not preserve(text):
            selected.add(key)
    return selected


def display_name(text):
    parts = PROTECTED.split(text)
    if preserve("".join(parts[::2])):
        return text
    for index in range(0, len(parts), 2):
        parts[index] = NAME.sub("Browsy", parts[index])
    return "".join(parts)


def localized(data, selected):
    records = unpack(data)
    changed = False
    for key in selected.intersection(records):
        original = records[key]
        if 57408 in selected and key in SHIELDS:
            short = records.get(57409)
            if short and b"\0" not in short and b"\0" not in original:
                records[key] = short if key == 57408 else original.replace(b"Brave Shields", short)
                changed |= records[key] != original
            continue
        if b"Brave" not in original or b"\0" in original:
            continue
        try:
            records[key] = display_name(original.decode("utf-8")).encode("utf-8")
        except UnicodeDecodeError:
            continue
        changed |= records[key] != original
    return pack(records) if changed else data


def brand_locales(resources):
    paths = list(resources.glob("*.lproj/locale.pak"))
    if any(path.is_symlink() or path.parent.is_symlink() for path in paths):
        raise ValueError("Unexpected locale resource link")
    selected = product_ids((resources / "en.lproj" / "locale.pak").read_bytes())
    for path in paths:
        original = path.read_bytes()
        updated = localized(original, selected)
        if updated != original:
            path.write_bytes(updated)


PERMISSION_PROMPTS = {
    "NSWebBrowserPublicKeyCredentialUsageDescription": "Browsy lets you create and use passkeys to sign in to websites.",
    "NSBluetoothAlwaysUsageDescription": "Browsy uses Bluetooth to confirm your phone is nearby for passkey sign-in and to connect to devices you choose.",
    "NSCameraUsageDescription": "Browsy lets sites you approve use your camera for video calls.",
    "NSMicrophoneUsageDescription": "Browsy lets sites you approve use your microphone for calls and voice messages.",
    "NSAudioCaptureUsageDescription": "Browsy can include system audio when you choose to share your screen with a site.",
}


def brand(line, english=False):
    if english:
        key = line.partition(" = ")[0].strip('"')
        if key in PERMISSION_PROMPTS:
            return f'{key} = "{PERMISSION_PROMPTS[key]}";\n'
    if line.startswith('CFBundleGetInfoString = '):
        return line.replace("Brave Browser", "Browsy", 1)
    if "UsageDescription = " in line or line.startswith('"Chromium Shortcut"'):
        return line.replace("Brave Browser", "Browsy").replace("Brave", "Browsy")
    return line


def brand_prompts(contents):
    # Keep the purpose strings in the main plist even when no locale matches.
    path = contents / "Info.plist"
    data = path.read_bytes()
    info = plistlib.loads(data)
    info.update(PERMISSION_PROMPTS)
    fmt = plistlib.FMT_BINARY if data.startswith(b"bplist") else plistlib.FMT_XML
    path.write_bytes(plistlib.dumps(info, fmt=fmt, sort_keys=False))
    for strings in (contents / "Resources").glob("*.lproj/InfoPlist.strings"):
        if strings.is_symlink() or strings.parent.is_symlink():
            raise ValueError("Unexpected localized plist link")
        english = re.split(r"[-_]", strings.parent.stem, maxsplit=1)[0] == "en"
        lines = strings.read_text(encoding="utf-8").splitlines(keepends=True)
        strings.write_text("".join(brand(line, english) for line in lines), encoding="utf-8")


if __name__ == "__main__":
    # This is a literal in the engine, not an Info.plist setting. It must never
    # fall back to a different product's storage service, even after an update.
    framework = pathlib.Path(sys.argv[1]).resolve()
    if framework.parent.name != "Frameworks" or framework.parents[2].name != "Browsy.app":
        raise SystemExit("Only a staged Browsy framework can be branded")
    before = b"\0Brave Safe Storage\0"
    # Existing profiles depend on this internal identifier. Renaming it with
    # the app would give Chromium a different key for passwords and cookies.
    after = b"\0JBrowse Encryption\0"
    with (framework / "Brave Browser Framework").open("r+b") as binary:
        with mmap.mmap(binary.fileno(), 0) as data:
            at = data.find(before)
            if at < 0 or data.rfind(before) != at or len(before) != len(after):
                raise SystemExit("Unexpected engine storage label. Review this version before building.")
            data[at:at + len(before)] = after

    # Localized macOS prompts should name the app requesting access. Preserve
    # upstream attribution and copyright strings verbatim.
    brand_prompts(framework.parents[1])
    brand_locales(framework / "Resources")
