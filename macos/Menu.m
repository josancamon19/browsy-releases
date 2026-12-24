#import "Browser.h"
#import "Import.h"
#import "Welcome.h"
#import "Media.h"
#import "Passkeys.h"
#import <CoreServices/CoreServices.h>
#import <Security/SecCode.h>
#import <UniformTypeIdentifiers/UniformTypeIdentifiers.h>

NSString *const BrowsySettingsURL = @"chrome-extension://jnhchmlbkdhkogiogllhdbfhndmpjked/settings.html";
NSString *const BrowsyImportURL = @"chrome-extension://jnhchmlbkdhkogiogllhdbfhndmpjked/import.html";

// Tests substitute only the native file selection. All entry points use
// the same background reader, review and explicit confirmation.
#ifdef BROWSY_ARC_FIXTURE
extern NSURL *BrowsySelectExport(NSOpenPanel *panel);
#else
static NSURL *BrowsySelectExport(NSOpenPanel *panel) {
    return panel.runModal==NSModalResponseOK ? panel.URL : nil;
}
#endif

NSURL *BrowsyChooseImportFile(BOOL chrome) {
    if (!BrowsyCanReadLocalSources()) return nil;
    NSOpenPanel *open = NSOpenPanel.openPanel;
    open.prompt = @"Review";
    open.allowsMultipleSelection = NO;
    open.canChooseDirectories = NO;
    if (chrome) {
        open.title = @"Import Chrome bookmarks";
        open.message = @"In Chrome’s Bookmark Manager, open the ⋮ menu and choose Export bookmarks. Select the HTML file here.";
        open.allowedContentTypes = @[UTTypeHTML];
    } else {
        open.title = @"Import Arc tabs and folders";
        open.message = @"Select StorableSidebar.json, a dated backup, an Arc Markdown export or a bookmarks HTML file. Only the selected file will be imported.";
        open.allowedContentTypes = @[[UTType typeWithFilenameExtension:@"md"] ?: UTTypePlainText, UTTypePlainText, UTTypeJSON, UTTypeHTML];
        // Arc keeps dated snapshots in the normally hidden Library directory.
        NSURL *directory=BrowsyImportSources.arcDirectory;
        if (directory) open.directoryURL=directory;
    }
    return BrowsySelectExport(open);
}

void BrowsyNewFolder(NSNumber *parent) {
    NSString *name=BrowsyPrompt(@"New folder",@"Folder name",nil,@"Create");
    if (name.length) BrowsyEdit(@{@"op":@"add",@"name":name,@"parent":parent});
}

// Match the first ten hex digits of codesign's CDHash in ./browsy --status.
// Keep the Security framework lookup out of browser startup.
NSString *BrowsyBuildID(void) {
    SecCodeRef code;
    if (SecCodeCopySelf(kSecCSDefaultFlags,&code)!=errSecSuccess) return nil;
    CFDictionaryRef info;
    OSStatus status=SecCodeCopySigningInformation(code,kSecCSDefaultFlags,&info);
    CFRelease(code);
    if (status!=errSecSuccess) return nil;
    NSDictionary *signature=CFBridgingRelease(info);
    NSData *hash=signature[(__bridge NSString *)kSecCodeInfoUnique];
    if (![hash isKindOfClass:NSData.class] || hash.length<5) return nil;
    const unsigned char *bytes=hash.bytes;
    return [NSString stringWithFormat:@"%02x%02x%02x%02x%02x",bytes[0],bytes[1],bytes[2],bytes[3],bytes[4]];
}

@interface BrowsyMenu : NSObject
@property(nonatomic) BOOL choosingDefault;
- (void)configureApplicationMenu:(NSMenu *)menu;
@end

@implementation BrowsyMenu
- (void)about:(id)sender {
#ifdef BROWSY_BACKGROUND
    return;
#endif
    NSString *version = [NSBundle.mainBundle objectForInfoDictionaryKey:@"BrowsyReleaseVersion"]
        ?: [NSBundle.mainBundle objectForInfoDictionaryKey:@"CFBundleShortVersionString"];
    NSString *build=BrowsyBuildID();
    NSDictionary *options=@{NSAboutPanelOptionApplicationName:@"Browsy",
          NSAboutPanelOptionApplicationVersion:version,
          NSAboutPanelOptionVersion:build ? [@"Apple silicon · Build " stringByAppendingString:build] : @"Apple silicon",
          @"Copyright":@"Open source · Powered by Chromium"};
    [NSApp orderFrontStandardAboutPanelWithOptions:options];
}
- (void)mediaPermissions:(id)sender {
#ifndef BROWSY_BACKGROUND
    BrowsyShowMediaPermissions(^(NSString *page) { [self showPage:page]; });
#endif
}

// Only request web links. Stop at the first declined system prompt so the
// user doesn't get asked again for the other scheme. Never claim HTML files.
+ (void)requestWebLinks:(void (^)(NSString *,void (^)(NSError *)))request
             completion:(void (^)(NSError *))done {
    request(@"http",^(NSError *error) {
        if (error) done(error);
        else request(@"https",done);
    });
}

#if !defined(BROWSY_BACKGROUND) && !defined(BROWSY_VISIBLE_AGENT)
static BOOL handlesLinks(NSString *scheme) {
    NSURL *sample=[NSURL URLWithString:[scheme stringByAppendingString:@"://example.invalid/"]];
    NSURL *current=[NSWorkspace.sharedWorkspace URLForApplicationToOpenURL:sample];
    return [current.URLByResolvingSymlinksInPath.path isEqual:NSBundle.mainBundle.bundleURL.URLByResolvingSymlinksInPath.path];
}
#endif

- (void)makeDefault:(id)sender {
#if !defined(BROWSY_BACKGROUND) && !defined(BROWSY_VISIBLE_AGENT)
    if (!BrowsyIsDesktopSession() || self.choosingDefault) return;
    NSURL *app=NSBundle.mainBundle.bundleURL;
    NSNumber *readOnly=nil;
    if (![app getResourceValue:&readOnly forKey:NSURLVolumeIsReadOnlyKey error:nil] || readOnly.boolValue) {
        BrowsyAlert(@"Open Browsy from Applications before making it your default browser.");
        return;
    }
    self.choosingDefault=YES;
    [BrowsyMenu requestWebLinks:^(NSString *scheme,void (^reply)(NSError *)) {
        if (handlesLinks(scheme)) { reply(nil); return; }
        [NSWorkspace.sharedWorkspace setDefaultApplicationAtURL:app toOpenURLsWithScheme:scheme
            completionHandler:^(NSError *error) {
                dispatch_async(dispatch_get_main_queue(),^{ reply(error); });
            }];
    } completion:^(NSError *error) {
        self.choosingDefault=NO;
        if (!error || !BrowsyIsDesktopSession() ||
            ([error.domain isEqual:NSCocoaErrorDomain] && error.code==NSUserCancelledError) ||
            ([error.domain isEqual:NSOSStatusErrorDomain] && error.code==userCanceledErr)) return;
        BrowsyAlert(@"To choose a default browser manually, open System Settings → Desktop & Dock → Default web browser.");
    }];
#endif
}

- (void)folder:(id)sender { BrowsyNewFolder(@0); }
- (void)importFolders:(id)sender { BrowsyImportFromBrowser(BrowsyCurrentWindowID(),NO); }
- (void)importChrome:(id)sender { BrowsyImportFromBrowser(BrowsyCurrentWindowID(),YES); }
- (void)showPage:(NSString *)url {
    NSNumber *number=BrowsyCurrentWindowID();
    if (!number) {
        BrowsyNewWindow();
        for (id<BrowsyWindow> win in NSApp.appleScriptWindows) {
            if ([win.mode isEqual:@"normal"]) {
                number=@(win.uniqueID.longLongValue);
                break;
            }
        }
    }
    if (number) BrowsyShowPage(number,url);
}
- (void)importData:(id)sender { [self showPage:BrowsyImportURL]; }
- (void)welcome:(id)sender {
    if (!BrowsyShowImport(BrowsyCurrentWindowID())) [self importData:sender];
}
- (void)settings:(id)sender { [self showPage:BrowsySettingsURL]; }
- (void)passkeys:(id)sender { BrowsyShowPasskeys(); }
- (void)help:(id)sender { [self showPage:[BrowsySettingsURL stringByAppendingString:@"#shortcuts"]]; }
- (void)toggleTabSidebar:(id)sender { BrowsyToggleSidebar(BrowsyCurrentWindowID()); }
- (void)configureApplicationMenu:(NSMenu *)menu {
    menu.title=@"Browsy";
    for (NSMenuItem *item in menu.itemArray) {
        if ([item.keyEquivalent isEqual:@","]) {
            item.title=@"Settings…";item.action=@selector(settings:);item.target=self;
            continue;
        }
        // The framework's import command only lists detected profiles.
        // Start with our Arc and Chrome choices, which include that dialog.
        if (item.tag==40014) {
            item.title=@"Import Browser Data…";item.action=@selector(welcome:);item.target=self;
            item.keyEquivalent=@"i";
            item.keyEquivalentModifierMask=NSEventModifierFlagControl|NSEventModifierFlagCommand;
            continue;
        }
        // Chromium's IDC_ABOUT is stable across locales. Hide and Quit keep
        // their native AppKit actions, targets and keyboard equivalents.
        if (item.tag==40018) {
            item.action=@selector(about:);
            item.target=self;
        } else if (item.action!=@selector(hide:) && item.action!=@selector(terminate:)) {
            continue;
        }
        item.title=[item.title stringByReplacingOccurrencesOfString:@"Brave" withString:@"Browsy"];
    }
    NSInteger settings=[menu indexOfItemWithTitle:@"Settings…"];
    NSMenuItem *media=[menu insertItemWithTitle:@"Camera, Mic & Screen Sharing…"
        action:@selector(mediaPermissions:) keyEquivalent:@"" atIndex:settings<0 ? 0 : settings+1];
    media.target=self;
    NSMenuItem *preferred=[menu insertItemWithTitle:@"Make Browsy the Default Browser…"
        action:@selector(makeDefault:) keyEquivalent:@"" atIndex:[menu indexOfItem:media]+1];
    preferred.target=self;
    preferred.hidden=!BrowsyIsDesktopSession();
}
- (BOOL)validateMenuItem:(NSMenuItem *)item {
    if (item.action==@selector(makeDefault:)) {
#if !defined(BROWSY_BACKGROUND) && !defined(BROWSY_VISIBLE_AGENT)
        if (!BrowsyIsDesktopSession() || self.choosingDefault) return NO;
        BOOL current=handlesLinks(@"http") && handlesLinks(@"https");
        item.title=current ? @"Browsy Is the Default Browser" : @"Make Browsy the Default Browser…";
        return !current;
#else
        return NO;
#endif
    }
    if (item.action==@selector(importFolders:) || item.action==@selector(importChrome:))
        return BrowsyCanReadLocalSources();
#ifdef BROWSY_BACKGROUND
    if (item.action==@selector(about:)) return NO;
    // No background fixture can issue a macOS privacy request.
    if (item.action==@selector(mediaPermissions:) || item.action==@selector(passkeys:)) return NO;
#endif
    if (item.action==@selector(folder:) || item.action==@selector(toggleTabSidebar:))
        return BrowsyCurrentWindowID()!=nil;
    return YES;
}
@end

void BrowsySetupMenu(void) {
    static BrowsyMenu *handler;
    if (handler || NSApp.mainMenu.numberOfItems<2) return;
    handler=[BrowsyMenu new];
    NSMenuItem *application=[NSApp.mainMenu itemAtIndex:0];
    application.title=@"Browsy";
    [handler configureApplicationMenu:application.submenu];
    for (NSMenuItem *item in NSApp.helpMenu.itemArray) {
        if (item.tag==40020 || [item.title isEqual:@"Brave Help"]) {
            item.title=@"Browsy Help";item.action=@selector(help:);item.target=handler;
        }
    }
    NSMenuItem *passkeys=[NSApp.helpMenu addItemWithTitle:@"Passkeys…"
        action:@selector(passkeys:) keyEquivalent:@""];
    passkeys.target=handler;
    // Chromium's View menu targets its own vertical tabs. Keep the existing
    // ⇧⌘L shortcut and route it to the panel supplied by this framework.
    for (NSMenuItem *group in NSApp.mainMenu.itemArray) {
        NSMenuItem *toggle=[group.submenu itemWithTag:34061];
        if (!toggle) continue;
        toggle.title=@"Toggle Sidebar";
        // A framework command tag would lose its key when windows switch.
        toggle.tag=0;
        toggle.keyEquivalent=@"L";
        toggle.keyEquivalentModifierMask=NSEventModifierFlagCommand;
        toggle.action=@selector(toggleTabSidebar:);
        toggle.target=handler;
        toggle.hidden=NO;
        break;
    }
    NSMenu *file=[NSApp.mainMenu itemAtIndex:1].submenu;
    [file addItem:NSMenuItem.separatorItem];
    NSMenuItem *newFolder=[file addItemWithTitle:@"New Sidebar Folder…" action:@selector(folder:) keyEquivalent:@"n"];
    newFolder.keyEquivalentModifierMask=NSEventModifierFlagCommand|NSEventModifierFlagControl;
    newFolder.target=handler;
    NSMenuItem *folders=[file addItemWithTitle:@"Import Arc Tabs and Folders…" action:@selector(importFolders:) keyEquivalent:@""];
    folders.target=handler;
    NSMenuItem *bookmarks=[file addItemWithTitle:@"Import Chrome Bookmarks…" action:@selector(importChrome:) keyEquivalent:@""];
    bookmarks.target=handler;
    NSMenuItem *data=[file addItemWithTitle:@"Import Passwords and Cookies…" action:@selector(importData:) keyEquivalent:@""];
    data.target=handler;
}
