#import "Browser.h"
#import "Media.h"
#import <Security/SecCode.h>
#import <UniformTypeIdentifiers/UniformTypeIdentifiers.h>
#include <sys/stat.h>
#include <fcntl.h>
#include <unistd.h>

NSString *const BrowsySettingsURL = @"chrome-extension://jnhchmlbkdhkogiogllhdbfhndmpjked/settings.html";
NSString *const BrowsyImportURL = @"chrome-extension://jnhchmlbkdhkogiogllhdbfhndmpjked/import.html";

// The separate sidebar test app supplies generated exports and review
// decisions. All file validation, preview text and persistence stay identical.
#ifdef BROWSY_ARC_FIXTURE
extern NSURL *BrowsySelectExport(NSOpenPanel *panel);
extern BOOL BrowsyReviewExport(NSAlert *review);
extern NSModalResponse BrowsyChooseSource(NSAlert *choice);
extern NSURL *BrowsyLocalSource(BOOL chrome);
#else
static NSModalResponse BrowsyChooseSource(NSAlert *choice) {
    return choice.runModal;
}
static NSURL *BrowsyLocalSource(BOOL chrome) {
    return [[NSURL fileURLWithPath:NSHomeDirectory() isDirectory:YES]
        URLByAppendingPathComponent:chrome?@"Library/Application Support/Google/Chrome"
                                         :@"Library/Application Support/Arc/StorableSidebar.json"];
}
static NSURL *BrowsySelectExport(NSOpenPanel *panel) {
    return panel.runModal==NSModalResponseOK ? panel.URL : nil;
}
static BOOL BrowsyReviewExport(NSAlert *review) {
    return review.runModal==NSAlertFirstButtonReturn;
}
#endif

// Only enumerate profiles after the user chooses This Mac. Avoid loading
// account details or Preferences to identify profiles.
static NSArray<NSString *> *bookmarkProfiles(NSURL *root) {
    struct stat entry;
    NSMutableArray<NSString *> *names=[NSMutableArray new];
    if (lstat(root.fileSystemRepresentation,&entry)==0 && S_ISDIR(entry.st_mode)) {
        for (NSString *name in [NSFileManager.defaultManager contentsOfDirectoryAtPath:root.path error:nil]) {
            if (![name isEqual:@"Default"] &&
                [name rangeOfString:@"^Profile [0-9]+$" options:NSRegularExpressionSearch].length!=name.length) continue;
            NSURL *profile=[root URLByAppendingPathComponent:name isDirectory:YES];
            if (lstat(profile.fileSystemRepresentation,&entry) || !S_ISDIR(entry.st_mode)) continue;
            NSURL *bookmarks=[profile URLByAppendingPathComponent:@"Bookmarks"];
            if (lstat(bookmarks.fileSystemRepresentation,&entry)==0 && S_ISREG(entry.st_mode)) [names addObject:name];
        }
    }
    [names sortUsingSelector:@selector(localizedStandardCompare:)];
    return names;
}

static NSURL *chromeBookmarks(void) {
    NSURL *root=BrowsyLocalSource(YES);
    NSArray<NSString *> *names=bookmarkProfiles(root);
    if (!names.count) {
        BrowsyAlert(@"No Chrome bookmarks found on this Mac. Choose a bookmarks HTML export from Chrome instead.");
        return nil;
    }
    NSString *selected=names.firstObject;
    if (names.count>1) {
        NSAlert *choice=[NSAlert new];
        choice.messageText=@"Choose a Chrome profile";
        choice.informativeText=@"Find the profile folder at the end of Profile Path in chrome://version.";
        NSPopUpButton *picker=[[NSPopUpButton alloc] initWithFrame:NSMakeRect(0,0,260,26) pullsDown:NO];
        [picker addItemsWithTitles:names];
        choice.accessoryView=picker;
        [choice addButtonWithTitle:@"Review"];
        [choice addButtonWithTitle:@"Cancel"];
        if (BrowsyChooseSource(choice)!=NSAlertFirstButtonReturn) return nil;
        selected=picker.titleOfSelectedItem;
    }
    return [[root URLByAppendingPathComponent:selected isDirectory:YES] URLByAppendingPathComponent:@"Bookmarks"];
}

// Read a bounded snapshot through the same descriptor we checked. A
// replacement during the review cannot change what the user approved.
static NSString *readExport(NSURL *source, NSUInteger limit) {
    if (!source.isFileURL) return nil;
    int fd=open(source.fileSystemRepresentation,O_RDONLY|O_NOFOLLOW|O_NONBLOCK|O_CLOEXEC);
    if (fd<0) return nil;
    struct stat entry;
    if (fstat(fd,&entry) || !S_ISREG(entry.st_mode) || entry.st_size<=0 || (uint64_t)entry.st_size>limit) {
        close(fd);
        return nil;
    }
    NSFileHandle *file=[[NSFileHandle alloc] initWithFileDescriptor:fd closeOnDealloc:YES];
    NSData *data=[file readDataUpToLength:entry.st_size+1 error:nil];
    [file closeAndReturnError:nil];
    if (data.length!=(NSUInteger)entry.st_size) return nil;
    return [[NSString alloc] initWithData:data encoding:NSUTF8StringEncoding];
}

static void reviewExport(NSURL *source, NSString *operation, NSString *field, NSString *folder, BOOL arcBookmarks) {
#if defined(BROWSY_BACKGROUND) && !defined(BROWSY_ARC_FIXTURE)
    return;
#endif
    if (!source) return;
    BOOL json=[field isEqual:@"json"];
    NSString *text=readExport(source,(json?16:4)*1024*1024);
    if (!text.length) {
        BrowsyAlert(json?@"Choose a readable sidebar or bookmarks file of up to 16 MB."
                        :@"Choose a readable UTF-8 export of up to 4 MB.");
        return;
    }
    NSMutableDictionary *request=[@{@"op":operation,field:text,@"preview":@YES} mutableCopy];
    if (arcBookmarks) {
        NSURL *root=[source.URLByDeletingLastPathComponent URLByAppendingPathComponent:@"User Data" isDirectory:YES];
        NSMutableArray *stores=[NSMutableArray new];
        NSUInteger available=16*1024*1024;
        for (NSString *name in bookmarkProfiles(root)) {
            NSURL *profile=[root URLByAppendingPathComponent:name isDirectory:YES];
            NSString *data=readExport([profile URLByAppendingPathComponent:@"Bookmarks"],available);
            NSUInteger size=[data lengthOfBytesUsingEncoding:NSUTF8StringEncoding];
            if (!size || size>available) {
                BrowsyAlert(@"Couldn’t read Arc’s bookmarks. Turn off Include bookmarks to import just the sidebar.");
                return;
            }
            available-=size;
            [stores addObject:@[name,data]];
        }
        request[@"bookmarks"]=stores;
    }
    NSDictionary *result = BrowsyRequest(request);
    if (result[@"error"]) {BrowsyAlert(result[@"error"]);return;}
    NSAlert *review = [NSAlert new];
    NSInteger count = [result[@"pages"] integerValue];
    review.messageText = [NSString stringWithFormat:@"Import %ld saved %@?",(long)count,count==1?@"page":@"pages"];
    NSInteger folders=[result[@"folders"] integerValue], skipped=[result[@"skipped"] integerValue];
    review.informativeText = [NSString stringWithFormat:
        @"Browsy will save the pages in %@ without opening them. It will create %ld %@ and skip %ld duplicate or unsupported %@.",
        folder,(long)folders,folders==1?@"folder":@"folders",(long)skipped,skipped==1?@"link":@"links"];
    [review addButtonWithTitle:@"Import"];
    [review addButtonWithTitle:@"Cancel"];
    if (BrowsyReviewExport(review)) {
        request[@"preview"]=@NO;
        BrowsyEdit(request);
    }
}

static void importBookmarks(BOOL chrome) {
#if defined(BROWSY_BACKGROUND) && !defined(BROWSY_ARC_FIXTURE)
    // A headless agent has no desktop file picker.
    return;
#endif
    NSAlert *choice=[NSAlert new];
    choice.messageText=chrome?@"Import Chrome bookmarks":@"Import Arc tabs and folders";
    choice.informativeText=chrome?
        @"Review Chrome bookmarks on this Mac or choose an HTML export. Passwords and cookies are imported separately.":
        @"This Mac reads Arc’s current sidebar. Choose File… lets you review a backup or Markdown export. Import passwords and cookies separately.";
    NSButton *include=nil;
    if (!chrome) {
        include=[NSButton checkboxWithTitle:@"Include bookmarks from all profiles (This Mac only)" target:nil action:nil];
        include.state=NSControlStateValueOn;
        [include sizeToFit];
        choice.accessoryView=include;
    }
    [choice addButtonWithTitle:@"This Mac"];
    [choice addButtonWithTitle:@"Choose File…"];
    [choice addButtonWithTitle:@"Cancel"];
    NSModalResponse result=BrowsyChooseSource(choice);
    if (result==NSAlertFirstButtonReturn) {
        if (chrome) reviewExport(chromeBookmarks(),@"import_chrome_bookmarks",@"json",@"From Chrome",NO);
        else reviewExport(BrowsyLocalSource(NO),@"import_arc_sidebar",@"json",@"From Arc",include.state==NSControlStateValueOn);
        return;
    }
    if (result!=NSAlertSecondButtonReturn) return;
    NSOpenPanel *open = NSOpenPanel.openPanel;
    open.prompt = @"Review";
    open.allowsMultipleSelection = NO;
    open.canChooseDirectories = NO;
    if (chrome) {
        open.title = @"Import Chrome bookmarks";
        open.message = @"In Chrome’s Bookmark Manager, open the ⋮ menu and choose Export bookmarks. Select the HTML file here.";
        open.allowedContentTypes = @[UTTypeHTML];
        reviewExport(BrowsySelectExport(open),@"import_chrome",@"html",@"From Chrome",NO);
    } else {
        open.title = @"Import Arc tabs and folders";
        open.message = @"Select StorableSidebar.json, a dated sidebar backup or an Arc Markdown export. Only the selected file will be imported.";
        open.allowedContentTypes = @[[UTType typeWithFilenameExtension:@"md"] ?: UTTypePlainText, UTTypePlainText, UTTypeJSON];
        // Arc keeps dated snapshots in the normally hidden Library directory.
        NSURL *directory=BrowsyLocalSource(NO).URLByDeletingLastPathComponent;
        struct stat entry;
        if (directory.isFileURL && lstat(directory.fileSystemRepresentation,&entry)==0 && S_ISDIR(entry.st_mode))
            open.directoryURL=directory;
        NSURL *file=BrowsySelectExport(open);
        // A chosen backup does not authorize reading neighboring profiles.
        if ([file.pathExtension.lowercaseString isEqual:@"json"])
            reviewExport(file,@"import_arc_sidebar",@"json",@"From Arc",NO);
        else
            reviewExport(file,@"import_arc",@"markdown",@"From Arc",NO);
    }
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
- (void)folder:(id)sender { BrowsyNewFolder(@0); }
- (void)importFolders:(id)sender { importBookmarks(NO); }
- (void)importChrome:(id)sender { importBookmarks(YES); }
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
- (void)settings:(id)sender { [self showPage:BrowsySettingsURL]; }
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
            item.title=@"Import Browser Data…";item.action=@selector(importData:);item.target=self;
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
}
- (BOOL)validateMenuItem:(NSMenuItem *)item {
#ifdef BROWSY_BACKGROUND
    if (item.action==@selector(about:)) return NO;
#ifndef BROWSY_ARC_FIXTURE
    if (item.action==@selector(importFolders:) || item.action==@selector(importChrome:)) return NO;
#endif
    // No background fixture can issue a macOS privacy request.
    if (item.action==@selector(mediaPermissions:)) return NO;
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
