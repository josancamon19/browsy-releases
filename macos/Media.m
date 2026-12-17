#import "Media.h"

#if !defined(BROWSY_BACKGROUND) || defined(BROWSY_MEDIA_PANEL_TEST)
#import <AVFoundation/AVFoundation.h>

#ifndef BROWSY_BACKGROUND
@interface BrowsyMacAccess : NSObject <BrowsyMediaAccess>
@end

@implementation BrowsyMacAccess
static AVMediaType inputType(BrowsyMediaKind kind) {
    NSCParameterAssert(kind==BrowsyCamera || kind==BrowsyMicrophone);
    return kind==BrowsyCamera ? AVMediaTypeVideo : AVMediaTypeAudio;
}
- (BrowsyMediaStatus)status:(BrowsyMediaKind)kind {
    switch ([AVCaptureDevice authorizationStatusForMediaType:inputType(kind)]) {
        case AVAuthorizationStatusNotDetermined: return BrowsyCanAsk;
        case AVAuthorizationStatusDenied: return BrowsyBlocked;
        case AVAuthorizationStatusAuthorized: return BrowsyAllowed;
        default: return BrowsyRestricted;
    }
}
- (void)request:(BrowsyMediaKind)kind completion:(dispatch_block_t)completion {
    [AVCaptureDevice requestAccessForMediaType:inputType(kind) completionHandler:^(BOOL granted) {
        dispatch_async(dispatch_get_main_queue(),completion);
    }];
}
- (void)countDevices:(BrowsyMediaKind)kind completion:(void (^)(NSUInteger))completion {
    // Discovery can be slow for an external camera. No capture session,
    // input or stream is created. Never retain the device or its identity.
    dispatch_async(dispatch_get_global_queue(QOS_CLASS_USER_INITIATED,0),^{
        AVMediaType type=inputType(kind);
        NSArray *types=kind==BrowsyCamera ?
            @[AVCaptureDeviceTypeBuiltInWideAngleCamera,AVCaptureDeviceTypeExternal,
              AVCaptureDeviceTypeContinuityCamera,AVCaptureDeviceTypeDeskViewCamera] :
            @[AVCaptureDeviceTypeMicrophone,AVCaptureDeviceTypeExternal];
        AVCaptureDeviceDiscoverySession *session=[AVCaptureDeviceDiscoverySession
            discoverySessionWithDeviceTypes:types mediaType:type position:AVCaptureDevicePositionUnspecified];
        NSUInteger count=session.devices.count;
        if (!count && [AVCaptureDevice defaultDeviceWithMediaType:type]) count=1;
        dispatch_async(dispatch_get_main_queue(),^{ completion(count); });
    });
}
- (BOOL)openSystemSettings:(NSURL *)url {
    return [NSWorkspace.sharedWorkspace openURL:url];
}
@end

static BrowsyMediaPanel *current;
void BrowsyShowMediaPermissions(void (^showPage)(NSString *)) {
    if (!current) {
        current=[[BrowsyMediaPanel alloc] initWithAccess:[BrowsyMacAccess new] showPage:showPage];
        [current.window center];
    }
    [current refresh];
    [current showWindow:nil];
}
#endif

@interface BrowsyMediaPanel () <NSWindowDelegate>
@end

@implementation BrowsyMediaPanel {
    id<BrowsyMediaAccess> _access;
    void (^_showPage)(NSString *);
    NSButton *_action[3];
    NSTextField *_status[3];
    BrowsyMediaStatus _shown[2];
    NSUInteger _revision;
    BOOL _waiting;
    BOOL _missing[2];
}

// Applying alpha directly to labelColor freezes the current appearance.
static NSColor *detailColor(void) {
    return [NSColor colorWithName:nil dynamicProvider:^NSColor *(NSAppearance *appearance) {
        NSString *style=[appearance bestMatchFromAppearancesWithNames:@[NSAppearanceNameAqua,NSAppearanceNameDarkAqua]];
        return [NSColor colorWithWhite:[style isEqual:NSAppearanceNameDarkAqua]?1:0 alpha:0.72];
    }];
}

static NSTextField *label(NSView *parent,NSString *text,NSRect frame,BOOL detail) {
    NSTextField *view=[NSTextField labelWithString:text];
    view.font=[NSFont systemFontOfSize:detail?12:13 weight:detail?NSFontWeightRegular:NSFontWeightMedium];
    if (detail) view.textColor=detailColor();
    view.frame=frame;
    [parent addSubview:view];
    return view;
}

- (instancetype)initWithAccess:(id<BrowsyMediaAccess>)access showPage:(void (^)(NSString *))showPage {
    NSPanel *panel=[[NSPanel alloc] initWithContentRect:NSMakeRect(0,0,450,288)
        styleMask:NSWindowStyleMaskTitled|NSWindowStyleMaskClosable
        backing:NSBackingStoreBuffered defer:YES];
    self=[super initWithWindow:panel];
    if (!self) return nil;
    _access=access;
    _showPage=[showPage copy];
    panel.title=@"Camera, Mic & Screen Sharing";
    panel.releasedWhenClosed=NO;
    panel.hidesOnDeactivate=NO;
    panel.restorable=NO;
    panel.excludedFromWindowsMenu=YES;
    panel.collectionBehavior=NSWindowCollectionBehaviorFullScreenAuxiliary;
    panel.delegate=self;
    NSView *body=panel.contentView;
    NSArray *titles=@[@"Camera",@"Microphone",@"Screen sharing"];
    for (NSInteger i=0;i<3;i++) {
        CGFloat y=232-59*i;
        label(body,titles[i],NSMakeRect(22,y+18,245,18),NO);
        _status[i]=label(body,@"",NSMakeRect(22,y,245,17),YES);
        _status[i].identifier=@[@"cameraStatus",@"microphoneStatus",@"screenStatus"][i];
        _action[i]=[NSButton buttonWithTitle:@"" target:self action:@selector(choose:)];
        _action[i].tag=i;
        _action[i].frame=NSMakeRect(273,y+1,158,32);
        [body addSubview:_action[i]];
        NSBox *line=[[NSBox alloc] initWithFrame:NSMakeRect(24,y-13,402,5)];
        line.boxType=NSBoxSeparator;
        [body addSubview:line];
    }
    NSTextField *note=[NSTextField wrappingLabelWithString:
        @"Start sharing on the site to pick a tab, window or screen. Reconnect missing devices. Clear any camera or mic block in Site Settings and reload the site."];
    note.frame=NSMakeRect(22,48,406,47);
    note.font=[NSFont systemFontOfSize:12];
    note.textColor=detailColor();
    [body addSubview:note];
    NSButton *done=[NSButton buttonWithTitle:@"Done" target:self action:@selector(close)];
    done.frame=NSMakeRect(346,13,85,32);
    done.keyEquivalent=@"\r";
    [body addSubview:done];
    NSNotificationCenter *center=NSNotificationCenter.defaultCenter;
    for (NSString *name in @[NSApplicationDidBecomeActiveNotification,AVCaptureDeviceWasConnectedNotification,
                              AVCaptureDeviceWasDisconnectedNotification])
        [center addObserver:self selector:@selector(changed:) name:name object:nil];
    return self;
}

- (void)windowWillClose:(NSNotification *)notification {
    [NSNotificationCenter.defaultCenter removeObserver:self];
    _revision++;
#ifndef BROWSY_BACKGROUND
    if (current==self) current=nil;
#endif
}
- (void)changed:(NSNotification *)notification {
    // Device change notifications may arrive on a capture thread.
    __weak BrowsyMediaPanel *panel=self;
    dispatch_async(dispatch_get_main_queue(),^{ [panel refresh]; });
}
- (void)describe:(BrowsyMediaKind)kind status:(NSString *)status button:(NSString *)title {
    _status[kind].stringValue=status;
    NSButton *button=_action[kind];
    button.title=title;
    button.enabled=!_waiting;
    NSString *name=@[@"Camera",@"Microphone",@"Screen sharing"][kind];
    button.accessibilityLabel=[NSString stringWithFormat:@"%@, %@, %@",name,status,title];
}
- (void)refresh {
    NSUInteger revision=++_revision;
    // Global screen recording access doesn't tell us whether a user can
    // share a tab or grant access to a source through the macOS picker.
    [self describe:BrowsyScreen status:@"Choose what to share each time" button:@"System Settings…"];
    for (BrowsyMediaKind kind=BrowsyCamera;kind<=BrowsyMicrophone;kind++) {
        BrowsyMediaStatus status=[_access status:kind];
        _shown[kind]=status;
        if (status==BrowsyAllowed) {
            [self describe:kind status:@"Allowed · Checking input…" button:_missing[kind]?@"Check Again":@"Site Settings…"];
            if (_missing[kind]) _action[kind].enabled=NO;
            __weak BrowsyMediaPanel *panel=self;
            [_access countDevices:kind completion:^(NSUInteger count) {
                BrowsyMediaPanel *owner=panel;
                if (!owner || owner->_revision!=revision) return;
                NSString *device=kind==BrowsyCamera ? @"camera" : @"microphone";
                NSString *detail=count ?
                    [NSString stringWithFormat:@"Allowed · %lu %@%@ detected",(unsigned long)count,device,count==1?@"":@"s"] :
                    [NSString stringWithFormat:@"Allowed · No %@ detected",device];
                owner->_missing[kind]=!count;
                [owner describe:kind status:detail button:count?@"Site Settings…":@"Check Again"];
            }];
        } else if (status==BrowsyCanAsk) {
            [self describe:kind status:@"Not requested" button:@"Ask macOS…"];
        } else {
            [self describe:kind status:status==BrowsyRestricted ? @"Restricted by macOS" : @"Blocked by macOS"
                     button:@"System Settings…"];
        }
    }
}
- (void)openSettings:(BrowsyMediaKind)kind {
    NSString *pane=@[@"Camera",@"Microphone",@"ScreenCapture"][kind];
    NSString *address=[@"x-apple.systempreferences:com.apple.preference.security?Privacy_" stringByAppendingString:pane];
    if (![_access openSystemSettings:[NSURL URLWithString:address]])
        [self describe:kind status:@"Open Privacy & Security on this Mac" button:@"System Settings…"];
}
- (void)choose:(NSButton *)sender {
    if (_waiting) return;
    BrowsyMediaKind kind=sender.tag;
    if (kind<BrowsyCamera || kind>BrowsyScreen || _action[kind]!=sender) return;
    if (kind==BrowsyScreen) {
        [self openSettings:kind];
        return;
    }
    BrowsyMediaStatus status=[_access status:kind];
    // An input can change while macOS brings the panel back to the front.
    // A click on a settings link must never turn into a permission request.
    if (status!=_shown[kind]) {
        [self refresh];
        return;
    }
    if (status==BrowsyCanAsk) {
        _waiting=YES;
        for (NSInteger i=0;i<3;i++) _action[i].enabled=NO;
        __weak BrowsyMediaPanel *panel=self;
        [_access request:kind completion:^{
            BrowsyMediaPanel *owner=panel;
            if (!owner) return;
            owner->_waiting=NO;
            [owner refresh];
        }];
    } else if (status==BrowsyAllowed) {
        if (_missing[kind]) {
            [self refresh];
            return;
        }
        void (^showPage)(NSString *)=_showPage;
        [self close];
        showPage(kind==BrowsyCamera ? @"chrome://settings/content/camera" : @"chrome://settings/content/microphone");
    } else {
        [self openSettings:kind];
    }
}
@end
#endif
