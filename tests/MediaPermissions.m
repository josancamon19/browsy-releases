// AppKit builds the real panel offscreen. No macOS privacy APIs are linked
// into this test implementation and no real camera or microphone is queried.
#if !defined(BROWSY_BACKGROUND) || !defined(BROWSY_MEDIA_PANEL_TEST)
#error Requires the background UI fixture
#endif
#import "Media.h"

@interface BrowsyTestAccess : NSObject <BrowsyMediaAccess> {
@public
    BrowsyMediaStatus statuses[3];
    NSInteger requests[3],checks[3];
    NSUInteger microphones,screenProbes;
}
@property(copy) dispatch_block_t respond;
@property(copy) void (^finishCamera)(NSUInteger);
@property(copy) NSURL *opened;
@property BOOL settingsAvailable;
@end

@implementation BrowsyTestAccess
- (BrowsyMediaStatus)status:(BrowsyMediaKind)kind {
    if (kind==BrowsyScreen) screenProbes++;
    return statuses[kind];
}
- (void)request:(BrowsyMediaKind)kind completion:(dispatch_block_t)completion {
    requests[kind]++;
    self.respond=completion;
}
- (void)countDevices:(BrowsyMediaKind)kind completion:(void (^)(NSUInteger))completion {
    checks[kind]++;
    if (kind==BrowsyCamera) self.finishCamera=completion;
    else completion(microphones);
}
- (BOOL)openSystemSettings:(NSURL *)url {
    self.opened=url;
    return self.settingsAvailable;
}
@end

static BOOL validLayout(NSView *body) {
    for (NSView *element in body.subviews) {
        if (NSIsEmptyRect(element.frame) || !NSContainsRect(body.bounds,element.frame)) return NO;
        if ([element isKindOfClass:NSTextField.class]) {
            NSTextField *line=(NSTextField *)element;
            NSSize size=[line.cell cellSizeForBounds:NSMakeRect(0,0,NSWidth(line.frame),500)];
            if (size.height>NSHeight(line.frame)+1 || size.width>NSWidth(line.frame)+1) return NO;
        }
        for (NSView *other in body.subviews)
            if (other!=element && NSIntersectsRect(element.frame,other.frame)) return NO;
    }
    return YES;
}

static NSString *status(NSView *body,NSString *identifier) {
    for (NSTextField *label in body.subviews) {
        if ([label isKindOfClass:NSTextField.class] && [label.identifier isEqual:identifier])
            return label.stringValue;
    }
    return @"Missing status";
}

static BOOL press(NSButton *button) {
    return button.enabled && [button sendAction:button.action to:button.target];
}

NSString *BrowsyCheckMediaPanel(NSMenu *app,NSData *(^render)(NSView *)) {
    NSMenuItem *item=[app itemWithTitle:@"Camera, Mic & Screen Sharing…"];
    if (!item.target || ![item.target respondsToSelector:item.action] || [item.target validateMenuItem:item] ||
        [app indexOfItem:item]!=[app indexOfItemWithTitle:@"Settings…"]+1)
        return @"Missing, misplaced or enabled background media command";
    BrowsyTestAccess *mac=[BrowsyTestAccess new];
    __block NSString *site=nil;
    BrowsyMediaPanel *panel=[[BrowsyMediaPanel alloc] initWithAccess:mac showPage:^(NSString *page){ site=page; }];
    if (panel.window.visible || NSApp.active) return @"A permission test became visible";
    NSView *body=panel.window.contentView;
    NSButton *buttons[3]={nil,nil,nil};
    for (NSButton *button in body.subviews) {
        if ([button isKindOfClass:NSButton.class] && !button.keyEquivalent.length && button.tag>=0 && button.tag<=2)
            buttons[button.tag]=button;
    }
    NSButton *camera=buttons[0], *mic=buttons[1], *screen=buttons[2];
    [panel refresh];
    if (![camera.title isEqual:@"Ask macOS…"] || ![mic.title isEqual:@"Ask macOS…"] ||
        ![screen.title isEqual:@"System Settings…"] || mac.respond || mac.opened || mac->screenProbes ||
        mac->checks[0] || mac->checks[1] || mac->checks[2])
        return @"A fresh permission check probed screen recording, used a device, requested access or opened settings";
    // A stale control, including one with a valid tag, cannot request access.
    NSButton *other=[NSButton buttonWithTitle:@"Other" target:screen.target action:screen.action];
    for (NSNumber *tag in @[@(BrowsyCamera),@(BrowsyScreen),@(-1),@3]) {
        other.tag=tag.integerValue;
        [other sendAction:other.action to:other.target];
        if (mac.opened || mac.respond || mac->screenProbes) return @"Unexpected permission action";
    }
    NSString *guidance=status(body,@"screenStatus");
    if (![guidance containsString:@"each time"] || ![screen.accessibilityLabel containsString:guidance] || !validLayout(body))
        return @"Missing or unreadable guidance for choosing what to share";
    if (!press(camera) || !mac.respond || camera.enabled || mic.enabled || screen.enabled ||
        mac->requests[0]!=1 || mac->requests[1] || mac->requests[2])
        return @"Camera did not wait for its own macOS decision";
    mac->statuses[0]=BrowsyAllowed;
    mac.respond();
    if (!mac.finishCamera || mac->checks[0]!=1 || mac->checks[1] || mac->checks[2])
        return @"Only an authorized input can be checked";
    void (^stale)(NSUInteger)=mac.finishCamera;
    mac->statuses[0]=BrowsyBlocked;
    [panel refresh];
    stale(1);
    mac.settingsAvailable=YES;
    if (![status(body,@"cameraStatus") isEqual:@"Blocked by macOS"])
        return [@"Stale discovery changed camera status to " stringByAppendingString:status(body,@"cameraStatus")];
    if (!press(camera)) return @"Camera privacy settings button was unavailable";
    if (mac->requests[0]!=1) return @"A blocked camera requested permission again";
    // System Settings uses an opaque URL. NSURL.query can be nil even
    // when the destination contains the correct Mac privacy anchor.
    if (![mac.opened.absoluteString isEqual:@"x-apple.systempreferences:com.apple.preference.security?Privacy_Camera"])
        return [NSString stringWithFormat:@"Camera privacy pane did not open (%@)",mac.opened];
    mac->statuses[0]=BrowsyCanAsk;
    if (!press(camera) || mac->requests[0]!=1 || ![camera.title isEqual:@"Ask macOS…"])
        return @"A stale settings button requested permission";
    mac->statuses[0]=BrowsyBlocked;
    [panel refresh];
    if (!press(mic) || mac->requests[1]!=1) return @"The microphone did not ask independently";
    mac->statuses[1]=BrowsyRestricted;
    mac.respond();
    if (![status(body,@"microphoneStatus") isEqual:@"Restricted by macOS"] || !press(mic) ||
        ![mac.opened.absoluteString isEqual:@"x-apple.systempreferences:com.apple.preference.security?Privacy_Microphone"] || mac->requests[1]!=1)
        return @"Restricted microphone did not lead to the matching Mac privacy pane";
    if (!validLayout(body)) return @"Permission controls overlapped or failed to fit after a denial";
    if (![screen.title isEqual:@"System Settings…"] || !press(screen) ||
        mac->screenProbes || mac->requests[2] || mac->checks[2] ||
        ![mac.opened.absoluteString isEqual:@"x-apple.systempreferences:com.apple.preference.security?Privacy_ScreenCapture"])
        return @"Screen settings must open directly without probing or requesting screen access";
    mac.settingsAvailable=NO;
    if (!press(screen) || ![status(body,@"screenStatus") containsString:@"Privacy & Security"] || !validLayout(body))
        return @"Missing fallback if System Settings cannot open";
    mac->statuses[0]=mac->statuses[1]=mac->statuses[2]=BrowsyAllowed;
    [panel refresh];
    mac.finishCamera(1);
    if (![status(body,@"cameraStatus") containsString:@"1 camera detected"])
        return @"Single camera not reported";
    [panel refresh];
    mac.finishCamera(2);
    if (![status(body,@"cameraStatus") containsString:@"2 cameras detected"] ||
        ![status(body,@"microphoneStatus") containsString:@"No microphone detected"] ||
        ![status(body,@"screenStatus") isEqual:guidance] || ![screen.title isEqual:@"System Settings…"] ||
        mac->screenProbes || mac->requests[2] || mac->checks[2] || site || !validLayout(body))
        return @"Missing device, permission or presentation state";
    NSString *output=NSProcessInfo.processInfo.environment[@"BROWSY_UI_IMAGES"];
    for (NSString *appearance in @[NSAppearanceNameAqua,NSAppearanceNameDarkAqua]) {
        body.appearance=[NSAppearance appearanceNamed:appearance];
        [body layoutSubtreeIfNeeded];
        __block int readable=0;
        [body.effectiveAppearance performAsCurrentDrawingAppearance:^{
            BOOL dark=[appearance isEqual:NSAppearanceNameDarkAqua];
            for (NSTextField *text in body.subviews) {
                if (![text isKindOfClass:NSTextField.class] || text.font.pointSize!=12) continue;
                NSColor *color=[text.textColor colorUsingColorSpace:NSColorSpace.genericGrayColorSpace];
                if (color.alphaComponent>=0.70 && (dark?color.whiteComponent>0.9:color.whiteComponent<0.1)) readable++;
            }
        }];
        if (readable!=4) return [@"Unreadable input status or help text in " stringByAppendingString:appearance];
        if (output.length) {
            NSString *name=[NSString stringWithFormat:@"media-%@.png",appearance];
            if (![render(body) writeToFile:[output stringByAppendingPathComponent:name] atomically:YES])
                return @"Could not render the synthetic permissions panel";
        }
    }
    if (![mic.title isEqual:@"Check Again"]) return @"A missing microphone needs a recheck";
    NSInteger lastCount=mac->checks[1];
    mac->microphones=1;
    if (!press(mic) || site || mac->requests[1]!=1 || mac->checks[1]!=lastCount+1 ||
        ![status(body,@"microphoneStatus") containsString:@"1 microphone detected"] ||
        ![mic.title isEqual:@"Site Settings…"]) return @"The reconnected microphone did not recover";
    mac.finishCamera(0);
    if (![camera.title isEqual:@"Check Again"] || !press(camera) || camera.enabled || site || mac->requests[0]!=1)
        return @"Camera recheck opened settings, requested permission or remained active during discovery";
    mac.finishCamera(1);
    if (![camera.title isEqual:@"Site Settings…"] || !camera.enabled || !validLayout(body))
        return @"Reconnected camera did not restore site settings";
    if (!press(mic) || ![site isEqual:@"chrome://settings/content/microphone"] || NSApp.active)
        return @"An authorized input did not open its site settings";
    if (mac->screenProbes || mac->requests[2] || mac->checks[2])
        return @"Rechecking inputs must never probe or request screen access";
    return nil;
}
