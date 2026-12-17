// Native onboarding. No extra renderer, extension privileges or polling on
// subsequent launches. Debugging sessions keep the file-based guide.
#import "Welcome.h"
#import "Import.h"

#if !defined(BROWSY_BACKGROUND) || defined(BROWSY_ARC_FIXTURE)
static BrowsyWelcomePanel *current;
static const CGFloat width=424;

static NSStackView *stack(NSArray<NSView *> *views, BOOL vertical, CGFloat gap) {
    NSStackView *view=[NSStackView stackViewWithViews:views];
    view.orientation=vertical?NSUserInterfaceLayoutOrientationVertical:NSUserInterfaceLayoutOrientationHorizontal;
    view.alignment=vertical?NSLayoutAttributeLeading:NSLayoutAttributeCenterY;
    view.spacing=gap;
    return view;
}

static NSStackView *row(NSArray<NSView *> *views) {
    NSStackView *view=stack(views,NO,12);
    [view.widthAnchor constraintEqualToConstant:width].active=YES;
    return view;
}

static NSView *separator(void) {
    NSBox *line=[NSBox new];
    line.boxType=NSBoxSeparator;
    [line.widthAnchor constraintEqualToConstant:width].active=YES;
    return line;
}

static NSTextField *label(NSString *text, CGFloat size, NSFontWeight weight) {
    NSTextField *field=[NSTextField labelWithString:text];
    field.font=[NSFont systemFontOfSize:size weight:weight];
    field.textColor=NSColor.labelColor;
    return field;
}

static NSTextField *detail(NSString *value, CGFloat maxWidth) {
    NSTextField *text=[NSTextField wrappingLabelWithString:value];
    text.font=[NSFont systemFontOfSize:13];
    text.textColor=NSColor.labelColor;
    text.alphaValue=0.78;
    text.preferredMaxLayoutWidth=maxWidth;
    [text.widthAnchor constraintEqualToConstant:maxWidth].active=YES;
    [text setContentCompressionResistancePriority:NSLayoutPriorityRequired
                                  forOrientation:NSLayoutConstraintOrientationVertical];
    return text;
}

static NSImageView *symbol(NSString *name, CGFloat size) {
    NSImage *image=[NSImage imageWithSystemSymbolName:name accessibilityDescription:nil];
    NSImageView *icon=[NSImageView imageViewWithImage:image];
    icon.symbolConfiguration=[NSImageSymbolConfiguration configurationWithPointSize:size weight:NSFontWeightRegular];
    icon.contentTintColor=NSColor.labelColor;
    icon.alphaValue=0.76;
    [icon.widthAnchor constraintEqualToConstant:size+10].active=YES;
    return icon;
}

static NSString *amount(NSNumber *count, NSString *unit) {
    return [NSString stringWithFormat:@"%@ %@%@",count,unit,count.integerValue==1?@"":@"s"];
}

static NSView *headerWithAction(NSString *title, NSString *subtitle, NSButton *action) {
    NSImageView *logo=[NSImageView imageViewWithImage:NSApp.applicationIconImage];
    logo.imageScaling=NSImageScaleProportionallyUpOrDown;
    [logo.widthAnchor constraintEqualToConstant:52].active=YES;
    [logo.heightAnchor constraintEqualToConstant:52].active=YES;
    NSTextField *heading=label(title,23,NSFontWeightBold);
    heading.identifier=@"importTitle";
    NSView *text=stack(@[heading,detail(subtitle,width-64-(action?40:0))],YES,3);
    return row(action?@[logo,text,action]:@[logo,text]);
}

static NSView *header(NSString *title, NSString *subtitle) {
    return headerWithAction(title,subtitle,nil);
}

static dispatch_queue_t importQueue(void) {
    // Serialize large reads, even if a user backs out and starts again.
    static dispatch_once_t once;
    static dispatch_queue_t queue;
    dispatch_once(&once,^{
        queue=dispatch_queue_create("com.browsy.desktop.import",
            dispatch_queue_attr_make_with_qos_class(DISPATCH_QUEUE_SERIAL,QOS_CLASS_USER_INITIATED,0));
    });
    return queue;
}

static BOOL hasArcSource(BrowsyImportSources *sources) {
    return sources.hasArc || sources.arcBackups.count;
}

// Only catalog entries reach this formatter. Use the date printed in the
// filename, without guessing the timezone or relying on a file's copy date.
static NSString *backupTitle(NSString *file) {
    NSString *stamp=[file.stringByDeletingPathExtension componentsSeparatedByString:@"."].lastObject;
    NSArray<NSString *> *parts=[stamp componentsSeparatedByString:@"-"];
    if (parts.count!=7) return @"Sidebar backup";
    return [NSString stringWithFormat:@"Backup · %@-%@-%@  %@:%@:%@.%@",
        parts[0],parts[1],parts[2],parts[3],parts[4],parts[5],parts[6]];
}

@interface BrowsyWelcomePanel () <NSWindowDelegate>
@property(nonatomic,copy) NSNumber *windowID;
@end

@implementation BrowsyWelcomePanel {
    BrowsyImportSources *_sources;
    BOOL _firstRun, _chrome, _bookmarks;
    NSString *_profile, *_retryProfile, *_backup, *_scopeNote;
    __weak NSButton *_refresh;
    BrowsyImportDraft *_draft;
    NSDictionary *_summary;
    NSNumber *_folder;
}

- (instancetype)initWithSources:(BrowsyImportSources *)sources windowID:(NSNumber *)windowID firstRun:(BOOL)firstRun {
    self=[super initWithContentRect:NSMakeRect(0,0,width+56,320)
        styleMask:NSWindowStyleMaskTitled|NSWindowStyleMaskClosable backing:NSBackingStoreBuffered defer:YES];
    if (!self) return nil;
    self.titleVisibility=NSWindowTitleHidden;
    self.titlebarAppearsTransparent=YES;
    self.releasedWhenClosed=NO;
    self.restorable=NO;
    self.excludedFromWindowsMenu=YES;
    self.collectionBehavior=NSWindowCollectionBehaviorFullScreenAuxiliary;
    self.delegate=self;
    _windowID=windowID;
    _firstRun=firstRun;
    [self updateSources:sources];
    [self chooseSource:nil];
    return self;
}

- (BOOL)canChooseSource { return _refresh!=nil && !_draft; }
- (BrowsyImportOptions)options { return _sources.options; }

- (void)windowWillClose:(NSNotification *)notification {
    _refresh=nil;
    _draft=nil;
    _summary=nil;
    if (current==self) current=nil;
}

- (void)cancelOperation:(id)sender { [self performClose:sender]; }

- (NSButton *)button:(NSString *)text name:(NSString *)name action:(SEL)action {
    NSButton *control=[NSButton buttonWithTitle:text target:self action:action];
    control.identifier=name;
    [control.widthAnchor constraintGreaterThanOrEqualToConstant:82].active=YES;
    [control setContentCompressionResistancePriority:NSLayoutPriorityRequired
                                     forOrientation:NSLayoutConstraintOrientationHorizontal];
    return control;
}

// Keep the same window through selection, review and confirmation. Fit each
// step to its content and keep the top edge anchored for keyboard navigation.
- (void)render:(NSArray *)views title:(NSString *)title initial:(NSButton *)initial {
    self.title=title;
    NSStackView *body=stack(views,YES,18);
    body.edgeInsets=NSEdgeInsetsMake(0,28,24,28);
    NSRect old=self.frame;
    self.defaultButtonCell=nil;
    self.contentView=body;
    [self setContentSize:body.fittingSize];
    self.initialFirstResponder=initial;
    if ([initial.keyEquivalent isEqual:@"\r"]) [self setDefaultButtonCell:initial.cell];
    if (self.visible) {
        NSRect frame=self.frame;
        frame.origin.y=NSMaxY(old)-NSHeight(frame);
        [self setFrame:[self constrainFrameRect:frame toScreen:self.screen] display:YES];
        [self makeFirstResponder:initial];
        NSAccessibilityPostNotification(self,NSAccessibilityLayoutChangedNotification);
    }
}

- (void)toggleBookmarks:(NSButton *)button {
    _chrome=NO;
    _bookmarks=button.state==NSControlStateValueOn;
}
- (void)selectProfile:(NSPopUpButton *)picker {
    _chrome=YES;
    BOOL wasEncrypted=[_sources needsExportForChromeProfile:_profile];
    _profile=picker.titleOfSelectedItem;
    if (wasEncrypted!=[_sources needsExportForChromeProfile:_profile]) [self chooseSource:nil];
}
- (void)selectBackup:(NSPopUpButton *)picker {
    if (picker.window!=self || !self.canChooseSource) return;
    NSString *file=picker.selectedItem.representedObject;
    if (file ? ![_sources.arcBackups containsObject:file] : !_sources.hasArc) return;
    BOOL changedScope=(_backup==nil)!=(file==nil);
    _backup=file;
    _chrome=NO;
    if (changedScope) [self chooseSource:nil];
}

- (NSPopUpButton *)backupPicker {
    NSPopUpButton *picker=[[NSPopUpButton alloc] initWithFrame:NSZeroRect pullsDown:NO];
    picker.identifier=@"arcSidebar";
    picker.autoenablesItems=NO;
    picker.accessibilityLabel=@"Arc sidebar";
    picker.accessibilityHelp=@"Review the current sidebar or one dated backup. Backups exclude separate bookmark files.";
    if (_sources.hasArc) [picker addItemWithTitle:@"Current sidebar"];
    for (NSString *name in _sources.arcBackups) {
        NSMenuItem *item=[[NSMenuItem alloc] initWithTitle:backupTitle(name) action:nil keyEquivalent:@""];
        item.representedObject=name;
        item.toolTip=name;
        [picker.menu addItem:item];
        if ([_backup isEqual:name]) [picker selectItem:item];
    }
    [picker.widthAnchor constraintEqualToConstant:250].active=YES;
    picker.target=self;
    picker.action=@selector(selectBackup:);
    return picker;
}

- (NSStackView *)source:(BOOL)chrome {
    NSString *name=chrome?@"Google Chrome":@"Arc";
    if (chrome && _sources.chromeProfiles.count==1 && ![_profile isEqual:@"Default"])
        name=[name stringByAppendingFormat:@" · %@",_profile];
    BOOL needsExport=chrome && [_sources needsExportForChromeProfile:_profile];
    NSTextField *title=label(name,15,NSFontWeightSemibold);
    title.lineBreakMode=NSLineBreakByTruncatingTail;
    [title.widthAnchor constraintEqualToConstant:250].active=YES;
    NSString *what=chrome?@"Bookmarks and folders\nSave open tabs with ⇧⌘D in Chrome first.":@"Spaces, favorites, tabs and folders";
    if (needsExport) what=@"Encrypted bookmarks. In Chrome’s Bookmark Manager, choose ⋮ → Export bookmarks.";
    NSStackView *details=stack(@[title,detail(what,250)],YES,3);
    if (chrome && _sources.chromeProfiles.count>1) {
        NSPopUpButton *profiles=[[NSPopUpButton alloc] initWithFrame:NSZeroRect pullsDown:NO];
        profiles.identifier=@"chromeProfile";
        profiles.accessibilityLabel=@"Chrome profile";
        NSString *hint=@"In Chrome, open chrome://version and check the end of Profile Path.";
        profiles.accessibilityHelp=hint;
        [profiles addItemsWithTitles:_sources.chromeProfiles];
        [profiles selectItemWithTitle:_profile];
        [profiles.widthAnchor constraintEqualToConstant:197].active=YES;
        profiles.target=self;
        profiles.action=@selector(selectProfile:);
        [details addArrangedSubview:profiles];
        [details addArrangedSubview:detail(hint,250)];
    }
    if (!chrome && _sources.arcBackups.count) [details addArrangedSubview:[self backupPicker]];
    if (!chrome && _backup) {
        [details addArrangedSubview:detail(@"Only this backup will be imported.",250)];
    } else if (!chrome && _sources.hasArcBookmarks) {
        NSButton *include=[NSButton checkboxWithTitle:@"Include bookmarks from all profiles"
            target:self action:@selector(toggleBookmarks:)];
        include.state=_bookmarks?NSControlStateValueOn:NSControlStateValueOff;
        include.identifier=@"includeArcBookmarks";
        include.font=[NSFont systemFontOfSize:12];
        [details addArrangedSubview:include];
    } else if (!chrome && _sources.arcBookmarksUnavailable) {
        NSString *note=_sources.arcBookmarksEncrypted?@"Encrypted profile bookmarks stay in Arc. Choose File… accepts HTML exports.":
            @"Separate profile bookmarks are unavailable.";
        [details addArrangedSubview:detail(note,250)];
    }
    NSButton *button=[self button:needsExport?@"Use HTML…":@"Review…"
        name:chrome?@"reviewChrome":@"reviewArc" action:@selector(reviewSource:)];
    button.accessibilityLabel=needsExport?@"Choose a Chrome bookmarks HTML file":
        chrome?@"Review Chrome bookmarks":@"Review Arc tabs and folders";
    button.tag=chrome;
    return row(@[symbol(chrome?@"bookmark":@"sidebar.left",19),details,[NSView new],button]);
}

- (NSButton *)fileButton {
    if (_sources.options!=BrowsyImportAll) {
        NSButton *file=[self button:@"Choose File…" name:@"importFile" action:@selector(chooseFile:)];
        file.tag=_sources.options==BrowsyImportChromeBookmarks;
        return file;
    }
    NSPopUpButton *chooser=[[NSPopUpButton alloc] initWithFrame:NSZeroRect pullsDown:YES];
    chooser.identifier=@"importFile";
    [chooser addItemWithTitle:@"Choose File…"];
    for (NSString *title in @[@"Arc sidebar, Markdown or HTML…",@"Chrome bookmarks HTML…"]) {
        [chooser addItemWithTitle:title];
        chooser.lastItem.tag=chooser.numberOfItems-2;
        chooser.lastItem.target=self;
        chooser.lastItem.action=@selector(chooseFile:);
    }
    return chooser;
}

- (NSButton *)more {
    return [self button:@"Passwords & Cookies…" name:@"importMore" action:@selector(openGuide:)];
}

- (void)updateSources:(BrowsyImportSources *)sources {
    if (!_profile || ![sources.chromeProfiles containsObject:_profile]) _profile=sources.chromeProfiles.firstObject;
    if (!_backup || ![sources.arcBackups containsObject:_backup])
        _backup=sources.hasArc?nil:sources.arcBackups.firstObject;
    if (!hasArcSource(sources) || !_profile)
        _chrome=_profile!=nil || sources.options==BrowsyImportChromeBookmarks;
    if (!_sources.hasArcBookmarks || !sources.hasArcBookmarks) _bookmarks=sources.hasArcBookmarks;
    _sources=sources;
}

// A user may have just saved their Chrome tabs or switched profiles. Never
// let a late rescan change a preview that is already being prepared.
- (void)refreshSources:(id)sender {
    if (!_refresh.enabled || _draft) return;
    _refresh.enabled=NO;
    BrowsyImportOptions options=_sources.options;
    __weak NSButton *button=_refresh;
    __weak BrowsyWelcomePanel *owner=self;
    dispatch_async(importQueue(),^{
        BrowsyImportSources *sources=[BrowsyImportSources discoverSources:options];
        dispatch_async(dispatch_get_main_queue(),^{
            BrowsyWelcomePanel *panel=owner;
            if (!panel || !panel->_refresh || panel->_refresh!=button || panel->_draft) return;
            [panel updateSources:sources];
            [panel chooseSource:nil];
        });
    });
}

- (void)chooseSource:(id)sender {
    _folder=nil;
    _retryProfile=nil;
    _summary=nil;
    _draft=nil;
    _scopeNote=nil;
    BOOL arc=hasArcSource(_sources);
    BOOL found=arc || _profile;
    NSString *title=_firstRun?@"Welcome to Browsy":@"Import browser data";
    NSString *hint=@"Check again for Arc and Chrome profiles";
    NSString *missing=@"No local Arc sidebar or Chrome bookmarks found.";
    NSString *fallback=@"Choose an Arc sidebar or Markdown export, or an HTML bookmarks file from Arc or Chrome.";
    if (_sources.options==BrowsyImportChromeBookmarks) {
        title=@"Import from Chrome";
        hint=@"Check again for Chrome profiles";
        missing=@"No Chrome bookmarks found on this Mac.";
        fallback=@"Choose a bookmarks HTML file exported from Chrome’s Bookmark Manager.";
    } else if (_sources.options==BrowsyImportArc) {
        title=@"Import from Arc";
        hint=@"Check again for Arc";
        missing=@"No Arc sidebar found on this Mac.";
        fallback=@"Choose an Arc sidebar, a Markdown export or a bookmarks HTML file.";
    }
    NSImage *image=[NSImage imageWithSystemSymbolName:@"arrow.clockwise" accessibilityDescription:hint];
    NSButton *reload=[NSButton buttonWithImage:image target:self action:@selector(refreshSources:)];
    reload.identifier=@"refreshSources";
    reload.toolTip=hint;
    reload.accessibilityLabel=hint;
    reload.bordered=NO;
    [reload.widthAnchor constraintEqualToConstant:28].active=YES;
    [reload.heightAnchor constraintEqualToConstant:28].active=YES;
    _refresh=reload;
    NSString *subtitle=found?@"Bring your saved pages over from this Mac.":missing;
    NSMutableArray *items=[NSMutableArray arrayWithObjects:headerWithAction(title,subtitle,reload),separator(),nil];
    if (arc) [items addObject:[self source:NO]];
    if (arc && _profile) [items addObject:separator()];
    if (_profile) [items addObject:[self source:YES]];
    if (found) [items addObject:separator()];
    [items addObject:detail(found?@"Review before importing. Your original files stay untouched and pages stay closed until you open them.":fallback,width)];
    NSButton *done=[self button:_firstRun?@"Skip for Now":@"Done" name:@"welcomeSkip" action:@selector(performClose:)];
    [items addObject:row(@[[self fileButton],[self more],[NSView new],done])];
    [self render:items title:title initial:done];
}

- (void)chooseHTMLForProfile:(NSString *)profile {
    // Keep the explicit profile stable across the modal panel and retries.
    NSURL *file=BrowsyChooseImportFile(YES);
    if (file) [self readFile:file chrome:YES profile:profile];
}

- (void)retryHTML:(NSButton *)sender {
    if (_retryProfile && sender.window==self && !_draft) [self chooseHTMLForProfile:_retryProfile];
}

- (void)reviewSource:(NSButton *)sender {
    if (sender.window!=self || !self.canChooseSource) return;
    if (sender.tag && [_sources needsExportForChromeProfile:_profile])
        [self chooseHTMLForProfile:_profile];
    else [self readFile:nil chrome:sender.tag!=0 profile:sender.tag?_profile:nil];
}

- (void)chooseFile:(id)item {
    BOOL chrome=[item tag]!=0;
    NSURL *file=BrowsyChooseImportFile(chrome);
    // A generic export can be unrelated to the highlighted profile.
    if (file) [self readFile:file chrome:chrome profile:nil];
}

// Leave the source list in place for small, fast imports. Show progress
// only when reading takes long enough to be noticeable.
static void disableChoices(NSView *view) {
    if ([view isKindOfClass:NSButton.class] && ![view.identifier isEqual:@"welcomeSkip"])
        [(NSButton *)view setEnabled:NO];
    for (NSView *child in view.subviews) disableChoices(child);
}

- (void)readFile:(NSURL *)file chrome:(BOOL)chrome profile:(NSString *)profile {
    if (_draft) return;
    _chrome=chrome;
    // A local read can fail after discovery (truncated or newly synced stores).
    // Only a generic file selection is independent of the chosen profile.
    _retryProfile=chrome ? profile : nil;
    NSString *backup=(chrome || file) ? nil : _backup;
    BOOL include=!chrome && !file && !backup && _bookmarks;
    if (chrome && !file && !profile) return;
    BrowsyImportSources *sources=_sources;
    _scopeNote=nil;
    if (backup) _scopeNote=[backupTitle(backup) stringByAppendingString:@" · Sidebar only."];
    else if (!chrome && !file && sources.arcBookmarksUnavailable)
        _scopeNote=sources.arcBookmarksEncrypted?@"Sidebar only. Encrypted profile bookmarks stay in Arc.":
            @"Sidebar only. Separate profile bookmarks are unavailable.";
    _draft=[BrowsyImportDraft new];
    _refresh=nil;
    if (!_draft) { [self problem:@"Saved pages are unavailable."];return; }
    disableChoices(self.contentView);
    // The panel owns the only lasting reference. Back or Close immediately
    // drops queued drafts, before reading a file or starting a second parse.
    __weak BrowsyImportDraft *job=_draft;
    __weak BrowsyWelcomePanel *owner=self;
    dispatch_after(dispatch_time(DISPATCH_TIME_NOW,150*NSEC_PER_MSEC),dispatch_get_main_queue(),^{
        BrowsyWelcomePanel *panel=owner;
        if (!panel || !panel->_draft || panel->_draft!=job || panel->_summary) return;
        NSButton *cancel=[panel button:@"Cancel" name:@"importBack" action:@selector(chooseSource:)];
        [panel render:@[header(@"Preparing your preview…",@"Nothing has been saved yet."),row(@[[NSView new],cancel])]
            title:@"Reading saved pages" initial:cancel];
    });
    dispatch_async(importQueue(),^{
        @autoreleasepool {
            if (!job) return;
            NSString *error=nil;
            NSDictionary *request=file ? [BrowsyImportSources previewRequestForExport:file chrome:chrome error:&error]
                : backup ? [sources previewRequestForArcBackup:backup error:&error]
                : [sources previewRequestForChromeProfile:profile includeArcBookmarks:include error:&error];
            if (request && file && profile) {
                NSMutableDictionary *selected=[request mutableCopy];
                selected[@"profile"]=profile;
                request=selected;
            }
            // A sync or export may have changed the available stores. Back
            // must recover without asking the user to reopen the panel.
            BrowsyImportSources *updated=(!request && !file && job)?[BrowsyImportSources discoverSources:sources.options]:nil;
            NSDictionary *summary=request ? [job review:request] : nil;
            dispatch_async(dispatch_get_main_queue(),^{
                BrowsyWelcomePanel *panel=owner;
                if (!panel || !panel->_draft || panel->_draft!=job) return;
                if (!summary[@"pages"]) {
                    if (updated) [panel updateSources:updated];
                    [panel problem:error ?: summary[@"error"] ?: @"Choose a readable browser export."];
                    return;
                }
                panel->_summary=summary;
                [panel review];
            });
        }
    });
}

- (void)problem:(NSString *)reason {
    _draft=nil;
    _summary=nil;
    NSButton *back=[self button:@"Back" name:@"importBack" action:@selector(chooseSource:)];
    NSButton *retry=_retryProfile?[self button:@"Use HTML…" name:@"retryHTML" action:@selector(retryHTML:)]:[self fileButton];
    if (_retryProfile) reason=[NSString stringWithFormat:@"%@ · %@",_retryProfile,reason];
    [self render:@[header(@"No pages added",reason),separator(),row(@[retry,[self more],[NSView new],back])]
        title:@"No pages added" initial:back];
}

- (void)review {
    NSString *title=_chrome?@"Import from Chrome?":@"Import from Arc?";
    NSString *destination=[NSString stringWithFormat:@"Destination  ·  %@ in your sidebar",_summary[@"destination"]];
    if (_scopeNote) destination=[destination stringByAppendingFormat:@"\n%@",_scopeNote];
    NSMutableArray *items=[NSMutableArray arrayWithObjects:header(title,destination),separator(),nil];
    NSString *totals=[NSString stringWithFormat:@"%@  ·  %@",
        amount(_summary[@"pages"],@"page"),amount(_summary[@"folders"],@"new folder")];
    NSTextField *counts=label(totals,16,NSFontWeightSemibold);
    counts.identifier=@"importCounts";
    NSStackView *sample=stack(@[counts],YES,8);
    [sample setCustomSpacing:14 afterView:counts];
    NSArray<NSString *> *examples=_summary[@"examples"];
    for (NSString *example in examples) {
        NSTextField *name=label(example,13,NSFontWeightRegular);
        name.lineBreakMode=NSLineBreakByTruncatingTail;
        [name.widthAnchor constraintEqualToConstant:width-34].active=YES;
        [sample addArrangedSubview:row(@[symbol(@"doc.text",12),name])];
    }
    NSInteger remaining=[_summary[@"pages"] integerValue]-(NSInteger)examples.count;
    if (remaining>0) {
        NSString *more=[NSString stringWithFormat:@"And %ld more", (long)remaining];
        [sample addArrangedSubview:row(@[symbol(@"ellipsis",12),detail(more,width-34)])];
    }
    [items addObject:sample];
    NSInteger skipped=[_summary[@"skipped"] integerValue];
    if (skipped) {
        [items addObject:detail([NSString stringWithFormat:@"Skipping %@ duplicate or unsupported %@.",
            _summary[@"skipped"],skipped==1?@"link":@"links"],width)];
    }
    [items addObject:separator()];
    NSButton *back=[self button:@"Back" name:@"importBack" action:@selector(chooseSource:)];
    NSButton *cancel=[self button:@"Cancel" name:@"importCancel" action:@selector(performClose:)];
    NSButton *confirm=[self button:@"Import" name:@"importConfirm" action:@selector(confirm:)];
    confirm.keyEquivalent=@"\r";
    [items addObject:row(@[back,[NSView new],cancel,confirm])];
    [self render:items title:title initial:confirm];
}

- (void)confirm:(NSButton *)sender {
    if (!_draft || !_summary || !sender.enabled) return;
    sender.enabled=NO;
    NSString *error=[_draft accept];
    _draft=nil;
    if (error) { [self problem:error];return; }
    NSString *title=[amount(_summary[@"pages"],@"page") stringByAppendingString:@" added"];
    NSString *text=[NSString stringWithFormat:@"Saved in “%@”. Pages stay closed until you open them.",_summary[@"destination"]];
    if (_scopeNote) text=[text stringByAppendingFormat:@"\n%@",_scopeNote];
    _folder=_summary[@"folder"];
    _summary=nil;
    NSButton *done=[self button:@"Show in Sidebar" name:@"importDone" action:@selector(showFolder:)];
    done.keyEquivalent=@"\r";
    NSButton *again=[self button:@"Import More…" name:@"importAgain" action:@selector(chooseSource:)];
    NSButton *guide=[self button:@"See How" name:@"importMore" action:@selector(openGuide:)];
    guide.accessibilityLabel=@"Import passwords and cookies";
    NSMutableArray *items=[NSMutableArray arrayWithObjects:header(title,text),separator(),
        row(@[symbol(@"key",19),stack(@[label(@"Passwords and cookies",14,NSFontWeightSemibold),
            detail(@"Choose a file you exported.",250)],YES,3),[NSView new],guide]),nil];
    if (_chrome) {
        NSButton *history=[self button:@"Choose…" name:@"importHistory" action:@selector(openHistory:)];
        history.accessibilityLabel=@"Choose Chrome history to import";
        [items addObject:row(@[symbol(@"clock",19),stack(@[label(@"Browsing history",14,NSFontWeightSemibold),
            detail(@"Choose your Chrome profile and select only Browsing history.",250)],YES,3),[NSView new],history])];
    }
    [items addObject:separator()];
    [items addObject:row(@[again,[NSView new],done])];
    [self render:items title:title initial:done];
}

- (NSNumber *)returnToBrowser {
    NSNumber *target=_windowID;
    [self close];
    if (![BrowsyFindWindow(target).mode isEqual:@"normal"]) target=BrowsyCurrentWindowID();
    if (!target) {
        BrowsyNewWindow();
        for (id<BrowsyWindow> window in NSApp.appleScriptWindows) {
            if ([window.mode isEqual:@"normal"]) { target=@(window.uniqueID.longLongValue);break; }
        }
    }
#ifndef BROWSY_BACKGROUND
    if (target) BrowsyShowWindow(target);
#endif
    return target;
}

- (void)showFolder:(id)sender {
    NSNumber *folder=_folder;
    BrowsyRevealImport([self returnToBrowser],folder);
}

- (void)openPage:(NSString *)address {
    NSNumber *target=[self returnToBrowser];
    if (target) BrowsyShowPage(target,address);
}
- (void)openGuide:(id)sender {
    [self openPage:[BrowsyImportURL stringByAppendingString:_chrome?@"#chrome":@"#arc"]];
}
- (void)openHistory:(id)sender { [self openPage:@"chrome://settings/importData"]; }
@end
#endif

#if !defined(BROWSY_BACKGROUND) || defined(BROWSY_ARC_FIXTURE)
// The menu takes precedence over automatic discovery. Never let a late
// result interrupt another app or a user already typing in their browser.
static NSUInteger requestID;
static BOOL pending;
static id inputMonitor;

static void stopWaiting(void) {
    ++requestID;
    pending=NO;
    if (inputMonitor) {
        [NSEvent removeMonitor:inputMonitor];
        inputMonitor=nil;
    }
}

static void present(BrowsyImportSources *sources, NSNumber *windowID, BOOL firstRun) {
    stopWaiting();
    if (!BrowsyCanReadLocalSources()) return;
#ifdef BROWSY_BACKGROUND
    // A test build uses generated sources and an unordered panel.
    current=[[BrowsyWelcomePanel alloc] initWithSources:sources windowID:windowID firstRun:firstRun];
#else
    if (!NSApp.active || NSApp.modalWindow) return;
    NSWindow *window=BrowsyFindWindow(windowID).nativeHandle;
    if (window.attachedSheet) return;
    current=[[BrowsyWelcomePanel alloc] initWithSources:sources windowID:windowID firstRun:firstRun];
    if (window) {
        NSRect frame=current.frame;
        frame.origin=NSMakePoint(round(NSMidX(window.frame)-NSWidth(frame)/2),
                                 round(NSMidY(window.frame)-NSHeight(frame)/2));
        [current setFrame:[current constrainFrameRect:frame toScreen:window.screen] display:NO];
    } else [current center];
    [current makeKeyAndOrderFront:nil];
#endif
}

#ifdef BROWSY_BACKGROUND
BrowsyWelcomePanel *BrowsyOffscreenImport(void) { return current; }
void BrowsyOfferWelcome(id<BrowsyWindow> window) {}
#else
static void offerWhenReady(BrowsyImportSources *sources, NSNumber *windowID, NSString *tabID,
                           NSUInteger request, NSUInteger retries) {
    if (requestID!=request) return;
    id<BrowsyWindow> win=BrowsyFindWindow(windowID);
    NSWindow *window=win.nativeHandle;
    id<BrowsyTab> tab=win.activeTab;
    if (!win || ![win.mode isEqual:@"normal"] || window.miniaturized || win.tabs.count>1 ||
        (tabID && ![tab.uniqueID isEqual:tabID])) { stopWaiting();return; }
    // Chromium may still be attaching the first tab when discovery ends.
    if (retries && (!window.keyWindow || !NSApp.active || !tab.URL.length || [tab.URL isEqual:@"about:blank"])) {
        dispatch_after(dispatch_time(DISPATCH_TIME_NOW,50*NSEC_PER_MSEC),dispatch_get_main_queue(),^{
            offerWhenReady(sources,windowID,tabID,request,retries-1);
        });
        return;
    }
    NSString *page=tab.URL;
    NSString *start=[BrowsyImportURL stringByReplacingOccurrencesOfString:@"import.html" withString:@"newtab.html"];
    if (!window.visible || !window.keyWindow || !([page isEqual:@"chrome://newtab/"] ||
        [page isEqual:@"brave://newtab/"] || [page isEqual:start])) { stopWaiting();return; }
    present(sources,windowID,YES);
}

void BrowsyOfferWelcome(id<BrowsyWindow> window) {
    if (!window || pending || current || !BrowsyCanReadLocalSources()) return;
    pending=YES;
    NSUInteger request=++requestID;
    NSNumber *windowID=@(window.uniqueID.longLongValue);
    NSString *tabID=window.activeTab.uniqueID;
    inputMonitor=[NSEvent addLocalMonitorForEventsMatchingMask:NSEventMaskKeyDown|NSEventMaskLeftMouseDown|
            NSEventMaskRightMouseDown handler:^NSEvent *(NSEvent *event) {
        stopWaiting();
        return event;
    }];
    dispatch_async(importQueue(),^{
        BrowsyImportSources *sources=BrowsyImportSources.discover;
        dispatch_async(dispatch_get_main_queue(),^{
            if (requestID!=request) return;
            if (!hasArcSource(sources) && !sources.chromeProfiles.count) { stopWaiting();return; }
            offerWhenReady(sources,windowID,tabID,request,40);
        });
    });
}

#endif

static BOOL showImport(NSNumber *windowID, BrowsyImportOptions options) {
    if (!BrowsyCanReadLocalSources()) return NO;
    stopWaiting();
    if (current) {
        // Never replace a running read or an already reviewed draft.
        if (current.canChooseSource && current.options!=options) {
            [current close];
        } else {
            if (current.canChooseSource) {
                if (windowID) current.windowID=windowID;
                [current refreshSources:nil];
            }
#ifndef BROWSY_BACKGROUND
            [current makeKeyAndOrderFront:nil];
#endif
            return YES;
        }
    }
    pending=YES;
    NSUInteger request=requestID;
    dispatch_async(importQueue(),^{
        BrowsyImportSources *sources=[BrowsyImportSources discoverSources:options];
        dispatch_async(dispatch_get_main_queue(),^{
            if (requestID==request) present(sources,windowID,NO);
        });
    });
    return YES;
}

BOOL BrowsyShowImport(NSNumber *windowID) {
#ifdef BROWSY_BACKGROUND
    // In the offscreen fixture only the two source-specific File commands
    // use generated files. Exercise the agent's normal guide everywhere else.
    return NO;
#else
    return showImport(windowID,BrowsyImportAll);
#endif
}

void BrowsyImportFromBrowser(NSNumber *windowID, BOOL chrome) {
    showImport(windowID,chrome?BrowsyImportChromeBookmarks:BrowsyImportArc);
}
#else
void BrowsyOfferWelcome(id<BrowsyWindow> window) {}
BOOL BrowsyShowImport(NSNumber *windowID) { return NO; }
void BrowsyImportFromBrowser(NSNumber *windowID, BOOL chrome) {}
#endif
