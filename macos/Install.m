// A Finder double-click on the read-only installer gets a first-install
// choice before Chromium starts or any browser profile is opened.
#if (!defined(BROWSY_BACKGROUND) && !defined(BROWSY_VISIBLE_AGENT)) || defined(BROWSY_INSTALL_TEST)
#import <Cocoa/Cocoa.h>
#import <Security/Security.h>
#include <sys/mount.h>
#include <sys/stat.h>
#include <sys/xattr.h>
#include <stdio.h>
#include <unistd.h>

static BOOL isInstaller(NSURL *app,NSURL *volume,BOOL readOnly) {
    if (!readOnly || ![app.lastPathComponent isEqual:@"Browsy.app"] ||
        ![app.URLByDeletingLastPathComponent.path isEqual:volume.path]) return NO;
    NSString *link=[volume URLByAppendingPathComponent:@"Applications"].path;
    return [[[NSFileManager defaultManager] destinationOfSymbolicLinkAtPath:link error:nil]
        isEqual:@"/Applications"];
}

static BOOL exists(NSURL *file) {
    struct stat st;
    return !lstat(file.fileSystemRepresentation,&st) || errno!=ENOENT;
}

static NSURL *appIn(NSURL *directory) {
    return [directory URLByAppendingPathComponent:@"Browsy.app" isDirectory:YES];
}

// Read only the code identifier and full CDHash. An ad-hoc signature is not
// proof of publisher identity. The system still handles Gatekeeper at launch.
static NSData *signatureID(SecStaticCodeRef code) {
    CFDictionaryRef result;
    if (SecCodeCopySigningInformation(code,kSecCSDefaultFlags,&result)!=errSecSuccess) return nil;
    NSDictionary *info=CFBridgingRelease(result);
    if (![info[(__bridge NSString *)kSecCodeInfoIdentifier] isEqual:@"com.browsy.desktop"]) return nil;
    NSData *hash=info[(__bridge NSString *)kSecCodeInfoUnique];
    return [hash isKindOfClass:NSData.class] && hash.length ? hash : nil;
}

static NSData *verifiedID(NSURL *app) {
    SecStaticCodeRef code;
    if (SecStaticCodeCreateWithPath((__bridge CFURLRef)app,kSecCSDefaultFlags,&code)!=errSecSuccess) return nil;
    SecCSFlags flags=kSecCSCheckNestedCode|kSecCSStrictValidate|kSecCSCheckAllArchitectures;
    NSData *result=SecStaticCodeCheckValidity(code,flags,NULL)==errSecSuccess ? signatureID(code) : nil;
    CFRelease(code);
    return result;
}

static NSError *installError(NSString *reason) {
    return [NSError errorWithDomain:@"com.browsy.install" code:1
        userInfo:@{NSLocalizedDescriptionKey:reason}];
}

static NSError *fileError(void) {
    int code=errno;
    return [NSError errorWithDomain:NSPOSIXErrorDomain code:code userInfo:nil];
}

static BOOL retainedOrigin(NSURL *source,NSURL *copy) {
    // Preserve macOS download metadata. If the source has a quarantine
    // marker the copied bundle must carry one too. Never clear any attributes.
    const char *key="com.apple.quarantine";
    ssize_t length=getxattr(source.fileSystemRepresentation,key,NULL,0,0,XATTR_NOFOLLOW);
    if (length<0 && errno!=ENOATTR) return NO;
    struct statfs volume;
    if (statfs(source.fileSystemRepresentation,&volume)!=0) return NO;
    if (length<0 && !(volume.f_flags&MNT_QUARANTINE)) return YES;
    return getxattr(copy.fileSystemRepresentation,key,NULL,0,0,XATTR_NOFOLLOW)>0;
}

static NSError *installCopy(NSURL *source,NSURL *directory,NSData *expected) {
    if (!expected) return installError(@"Couldn’t verify the running copy of Browsy.");
    NSFileManager *files=NSFileManager.defaultManager;
    NSURL *target=appIn(directory);
    if (exists(target)) return installError(@"There’s already a copy here. It hasn’t been replaced.");
    struct stat st;
    if (lstat(directory.fileSystemRepresentation,&st)!=0) {
        if (errno!=ENOENT || mkdir(directory.fileSystemRepresentation,0755)!=0) return fileError();
        if (lstat(directory.fileSystemRepresentation,&st)!=0) return fileError();
    }
    if (!S_ISDIR(st.st_mode)) return installError(@"Choose a real Applications folder in Finder.");
    // Keep the staged copy on the target volume. Neither a collision nor a
    // simultaneous install may replace an existing app, directory or link.
    char path[PATH_MAX];
    NSURL *pattern=[directory URLByAppendingPathComponent:@".browsy.XXXXXXXX"];
    if (![pattern getFileSystemRepresentation:path maxLength:sizeof(path)])
        return installError(@"The Applications folder path is too long.");
    if (!mkdtemp(path)) return fileError();
    NSURL *stage=[NSURL fileURLWithFileSystemRepresentation:path isDirectory:YES relativeToURL:nil];
    NSURL *copy=appIn(stage);
    NSError *error=nil;
    if (![files copyItemAtURL:source toURL:copy error:&error]) {
        if (!error) error=installError(@"Couldn’t copy Browsy to Applications.");
    } else {
        if (![expected isEqual:verifiedID(copy)]) {
            error=installError(@"The copy didn’t match the signed app on the disk image.");
        } else if (!retainedOrigin(source,copy)) {
            error=installError(@"Use Finder to keep the Mac’s download information with this app.");
        } else if (renamex_np(copy.fileSystemRepresentation,target.fileSystemRepresentation,RENAME_EXCL)) {
            error=fileError();
        }
    }
    [files removeItemAtURL:stage error:nil];
    return error;
}

#ifndef BROWSY_INSTALL_TEST
static NSAlert *message(NSString *title,NSString *detail) {
    NSAlert *alert=[NSAlert new];
    // Launch Services may still be resolving the default application icon
    // when the first alert is built, before Chromium has even started.
    NSURL *iconURL=[NSBundle.mainBundle URLForResource:@"Browsy" withExtension:@"icns"];
    NSImage *icon=iconURL ? [[NSImage alloc] initWithContentsOfURL:iconURL] : nil;
    if (icon) alert.icon=icon;
    alert.messageText=title;
    alert.informativeText=detail;
    return alert;
}

static void reveal(NSURL *app) {
    [NSWorkspace.sharedWorkspace activateFileViewerSelectingURLs:@[app]];
}

static NSData *runningID(void) {
    SecCodeRef code;
    if (SecCodeCopySelf(kSecCSDefaultFlags,&code)!=errSecSuccess) return nil;
    NSData *hash=signatureID(code);
    CFRelease(code);
    return hash;
}

static void copyInBackground(NSURL *source,NSURL *directory,void (^done)(NSError *)) {
    dispatch_async(dispatch_get_global_queue(QOS_CLASS_USER_INITIATED,0),^{
        @autoreleasepool {
            NSError *error=installCopy(source,directory,runningID());
            dispatch_async(dispatch_get_main_queue(),^{ done(error); });
        }
    });
}

static void openInstalled(NSURL *target,void (^done)(NSError *)) {
    // Use Launch Services for the normal macOS checks on the installed
    // copy. Route the request to that path instead of this process.
    NSWorkspaceOpenConfiguration *config=NSWorkspaceOpenConfiguration.configuration;
    config.createsNewApplicationInstance=YES;
    [NSWorkspace.sharedWorkspace openApplicationAtURL:target configuration:config
        completionHandler:^(NSRunningApplication *app,NSError *error) {
            dispatch_async(dispatch_get_main_queue(),^{
                done(error ?: (app ? nil : installError(@"Please open Browsy from Applications.")));
            });
        }];
}

static void installAndOpen(NSURL *source,NSURL *directory) {
    NSURL *target=appIn(directory);
    NSWindow *progress=[[NSWindow alloc] initWithContentRect:NSMakeRect(0,0,364,94)
        styleMask:NSWindowStyleMaskTitled backing:NSBackingStoreBuffered defer:NO];
    progress.title=@"Installing Browsy…";
    progress.releasedWhenClosed=NO;
    NSTextField *status=[NSTextField labelWithString:@"Copying and checking the app…"];
    status.frame=NSMakeRect(16,53,332,22);
    status.alignment=NSTextAlignmentCenter;
    [progress.contentView addSubview:status];
    NSProgressIndicator *indicator=[[NSProgressIndicator alloc] initWithFrame:NSMakeRect(22,23,320,16)];
    indicator.indeterminate=YES;
    [progress.contentView addSubview:indicator];
    [indicator startAnimation:nil];
    [progress center];

    // Start only once the modal loop is ready to receive the result, even
    // when a permission error immediately prevents copying. Use a single
    // window so a system prompt can't be hidden by a second progress alert.
    __block NSError *failure=nil;
    __block BOOL installed=NO;
    void (^finish)(NSError *)=^(NSError *error) {
        failure=error;
        [NSApp stopModal];
    };
    [NSRunLoop.mainRunLoop performInModes:@[NSModalPanelRunLoopMode] block:^{
        copyInBackground(source,directory,^(NSError *error) {
            if (error) { finish(error); return; }
            installed=YES;
            progress.title=@"Opening Browsy…";
            status.stringValue=@"Once Browsy opens, eject the disk image.";
            openInstalled(target,finish);
        });
    }];
    [NSApp runModalForWindow:progress];
    [indicator stopAnimation:nil];
    [progress close];
    if (!failure) return;
    NSAlert *alert=installed ? message(@"Browsy is installed", [NSString stringWithFormat:
        @"macOS couldn’t open the installed copy. %@ You can find it in %@.",
        failure.localizedDescription,directory.path]) : message(@"Couldn’t install Browsy",failure.localizedDescription);
    [alert addButtonWithTitle:installed ? @"Show in Finder" : @"Show Disk Image"];
    [alert addButtonWithTitle:@"Quit"];
    if ([alert runModal]==NSAlertFirstButtonReturn) reveal(installed ? target : source);
}

BOOL BrowsyOfferInstall(void) {
    NSURL *source=NSBundle.mainBundle.bundleURL;
    struct statfs volume;
    if (statfs(source.fileSystemRepresentation,&volume)!=0) return NO;
    NSURL *root=[NSURL fileURLWithFileSystemRepresentation:volume.f_mntonname isDirectory:YES relativeToURL:nil];
    if (![root.URLByDeletingLastPathComponent.path isEqual:@"/Volumes"] ||
        !isInstaller(source,root,volume.f_flags&MNT_RDONLY)) return NO;
    [NSApplication sharedApplication];
    [NSApp setActivationPolicy:NSApplicationActivationPolicyRegular];
    [NSApp activate];
    NSURL *system=[NSURL fileURLWithPath:@"/Applications" isDirectory:YES];
    NSURL *user=[NSFileManager.defaultManager.homeDirectoryForCurrentUser URLByAppendingPathComponent:@"Applications"
        isDirectory:YES];
    for (NSURL *folder in @[system,user]) {
        NSURL *existing=appIn(folder);
        if (!exists(existing)) continue;
        NSAlert *alert=message(@"Browsy.app already exists", [NSString stringWithFormat:
            @"Your copy is in %@. To update, quit Browsy and drag the new app into the same folder in Finder.",folder.path]);
        [alert addButtonWithTitle:@"Show Existing Copy"];
        [alert addButtonWithTitle:@"Show Disk Image"];
        [alert addButtonWithTitle:@"Quit"];
        NSModalResponse choice=[alert runModal];
        if (choice==NSAlertFirstButtonReturn) reveal(existing);
        if (choice==NSAlertSecondButtonReturn) reveal(source);
        return YES;
    }
    BOOL shared=[NSFileManager.defaultManager isWritableFileAtPath:system.path];
    NSAlert *offer=message(@"Install Browsy?", shared
        ? @"Copy Browsy to Applications and open it. Then you can eject the disk image."
        : @"Install Browsy in your home Applications folder and open it. Only your account will use this copy.");
    [offer addButtonWithTitle:@"Install and Open"];
    [offer addButtonWithTitle:@"Show in Finder"];
    [offer addButtonWithTitle:@"Quit"];
    NSModalResponse choice=[offer runModal];
    if (choice==NSAlertFirstButtonReturn) installAndOpen(source,shared ? system : user);
    if (choice==NSAlertSecondButtonReturn) reveal(source);
    return YES;
}
#endif
#endif
