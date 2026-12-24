#import "Browser.h"
#import "Favicons.h"
#import "Welcome.h"

static NSColor *rgb(unsigned value) {
    return [NSColor colorWithSRGBRed:((value>>16)&255)/255.
                              green:((value>>8)&255)/255.
                               blue:(value&255)/255. alpha:1];
}
static BOOL darkAppearance(void) {
    NSString *style = [NSAppearance.currentDrawingAppearance bestMatchFromAppearancesWithNames:
                     @[NSAppearanceNameAqua, NSAppearanceNameDarkAqua]];
    return [style isEqual:NSAppearanceNameDarkAqua];
}
static NSColor *tone(unsigned light, unsigned dark) {
    return rgb(darkAppearance() ? dark : light);
}
static NSColor *ink(void) { return tone(0x232426,0xf0f0f2); }
static NSColor *muted(void) { return tone(0x56585c,0xb6b8bc); }
static NSColor *accent(void) { return tone(0x424449,0xd0d1d5); }
static void rounded(NSRect rect, CGFloat radius, NSColor *color) {
    [color setFill];
    [[NSBezierPath bezierPathWithRoundedRect:rect xRadius:radius yRadius:radius] fill];
}
static void label(NSString *text, NSRect rect, CGFloat size, NSFontWeight weight, NSColor *color) {
    if (rect.size.width<=0) return;
    NSFont *font = [NSFont systemFontOfSize:size weight:weight];
    NSMutableParagraphStyle *style = [NSMutableParagraphStyle new];
    style.lineBreakMode = NSLineBreakByTruncatingTail;
    NSDictionary *attrs = @{NSFontAttributeName:font, NSForegroundColorAttributeName:color,
                            NSParagraphStyleAttributeName:style};
    CGFloat height = ceil([text sizeWithAttributes:attrs].height);
    rect.origin.y = round(NSMidY(rect)-height/2);
    rect.size.height = height;
    [text drawInRect:rect withAttributes:attrs];
}

static void symbol(NSString *name, NSPoint center, CGFloat size, NSColor *color) {
    // All keys come from this file's fixed symbol and palette choices.
    static NSMutableDictionary<NSArray *, NSImage *> *symbols;
    if (!symbols) symbols=[NSMutableDictionary dictionary];
    NSArray *key=@[name,@(size),color];
    NSImage *image=symbols[key];
    if (!image) {
        NSImage *base=[NSImage imageWithSystemSymbolName:name accessibilityDescription:nil];
        NSImageSymbolConfiguration *config=[NSImageSymbolConfiguration configurationWithPointSize:size weight:NSFontWeightMedium];
        config=[config configurationByApplyingConfiguration:[NSImageSymbolConfiguration configurationWithPaletteColors:@[color]]];
        NSImage *vector=[base imageWithSymbolConfiguration:config];
        if (!vector) return;
        // Drawing a configured SF Symbol directly runs the vector renderer
        // on every resize. Let AppKit reuse the drawing at each backing scale.
        image=[NSImage imageWithSize:vector.size flipped:NO drawingHandler:^BOOL(NSRect bounds) {
            [vector drawInRect:bounds fromRect:NSZeroRect operation:NSCompositingOperationSourceOver
                      fraction:1 respectFlipped:YES hints:nil];
            return YES;
        }];
        symbols[key]=image;
    }
    NSRect rect = NSMakeRect(round(center.x-image.size.width/2),round(center.y-image.size.height/2),
                             image.size.width,image.size.height);
    [image drawInRect:rect fromRect:NSZeroRect operation:NSCompositingOperationSourceOver fraction:1 respectFlipped:YES hints:nil];
}

// Keep a site's color stable across launches, paths and title changes.
static NSColor *siteColor(NSString *host) {
    static const unsigned colors[][2]={
        {0x2666c5,0x83b8ff},{0xb83d50,0xff92a1},{0x167752,0x6edca8},
        {0x7546b5,0xc6a0ff},{0x9c5213,0xffbb72},{0x08718c,0x70d3ed},
        {0x4555bd,0x9eaeff},{0x04776f,0x62dbce},{0xaa3679,0xff94d2},
        {0x54722a,0xb2d37d},{0xb84129,0xff9b7b},{0x8c429e,0xe6a0fa}
    };
    uint32_t hash=2166136261u;
    for (NSUInteger i=0;i<host.length;i++) hash=(hash^[host characterAtIndex:i])*16777619u;
    const unsigned *pair=colors[hash%(sizeof(colors)/sizeof(colors[0]))];
    return tone(pair[0],pair[1]);
}

static void monogram(NSString *host,NSRect rect) {
    CGFloat size=NSWidth(rect);
    rounded(rect,round(size*0.25),siteColor(host));
    NSColor *foreground=tone(0xffffff,0x17191f);
    NSString *letter=[[host substringWithRange:[host rangeOfComposedCharacterSequenceAtIndex:0]] uppercaseString];
    NSDictionary *attributes=@{NSFontAttributeName:[NSFont systemFontOfSize:round(size*0.68) weight:NSFontWeightBold],
                               NSForegroundColorAttributeName:foreground};
    NSSize text=[letter sizeWithAttributes:attributes];
    if (text.width>size-1) {
        symbol(@"globe",NSMakePoint(NSMidX(rect),NSMidY(rect)),size*0.61,foreground);
        return;
    }
    [letter drawAtPoint:NSMakePoint(round(NSMidX(rect)-text.width/2),round(NSMidY(rect)-text.height/2))
         withAttributes:attributes];
}

static void favicon(NSString *address,NSImage *cached,NSPoint center,CGFloat size) {
    NSURL *url=[NSURL URLWithString:address];
    NSString *host=url.host.lowercaseString ?: @"";
    BOOL web=[url.scheme isEqual:@"https"] || [url.scheme isEqual:@"http"];
    NSRect rect=NSMakeRect(round(center.x-size/2),round(center.y-size/2),size,size);
    if (web && host.length) {
        if ([host hasPrefix:@"www."] && host.length>4) host=[host substringFromIndex:4];
        // The two bundled vector marks are masks. Give each a distinct
        // contrast-aware ink, leaving full-color site artwork untouched.
        NSColor *tint=cached.isTemplate ? siteColor(host) : nil;
        NSString *file=nil;
        if ((!cached || tint) && [host isEqual:@"github.com"]) {
            file=@"github.svg"; tint=tone(0x6542b4,0xc0a5ff);
        } else if ((!cached || tint) && [host isEqual:@"chatgpt.com"]) {
            file=@"chatgpt.svg"; tint=tone(0x00836a,0x45d6ac);
        } else if (!cached && [host isEqual:@"claude.ai"]) file=@"claude.ico";
        NSImage *image=cached;
        if (file) {
            static NSMutableDictionary *images;
            if (!images) images=[NSMutableDictionary dictionary];
            if (!images[file]) {
                NSURL *sites=[NSBundle.mainBundle.resourceURL URLByAppendingPathComponent:@"sites"];
                images[file]=[[NSImage alloc] initWithContentsOfURL:[sites URLByAppendingPathComponent:file]];
            }
            if (images[file]) image=images[file];
            else tint=nil;
        }
        if (image) {
            CGContextRef cg=NSGraphicsContext.currentContext.CGContext;
            if (tint) CGContextBeginTransparencyLayerWithRect(cg,rect,NULL);
            [image drawInRect:rect fromRect:NSZeroRect operation:NSCompositingOperationSourceOver
                     fraction:1 respectFlipped:YES hints:nil];
            if (tint) {
                [tint setFill];
                NSRectFillUsingOperation(rect,NSCompositingOperationSourceAtop);
                CGContextEndTransparencyLayer(cg);
            }
            return;
        }
        if ([host isEqual:@"mail.google.com"]) {
            symbol(@"envelope.fill",center,size*0.78,tone(0xd03933,0xff796e));
        } else if ([host isEqual:@"calendar.google.com"]) {
            symbol(@"calendar",center,size*0.82,tone(0x1765d3,0x78b5ff));
        } else if ([host isEqual:@"localhost"] || [host isEqual:@"127.0.0.1"] || [host isEqual:@"::1"]) {
            NSColor *colors[]={tone(0x1366c5,0x82baff),tone(0x117453,0x56d5ad),
                               tone(0x8640ac,0xd7a1ff),tone(0xa45110,0xffb56d)};
            symbol(@"terminal.fill",center,size*0.8,colors[url.port.unsignedIntegerValue%4]);
        } else if ([host isEqual:@"chromewebstore.google.com"]) {
            symbol(@"puzzlepiece.extension.fill",center,size*0.78,tone(0x16805f,0x57deb3));
        } else monogram(host,rect);
        return;
    }

    NSString *glyph=@"globe";
    NSColor *color=tone(0x3f68b9,0x8cbbff);
    if ([host isEqual:@"newtab"] || !address.length) glyph=@"square.on.square";
    else if ([host isEqual:@"extensions"] || [address hasPrefix:@"chrome-extension:"]) {
        glyph=[host isEqual:@"extensions"] ? @"puzzlepiece.extension" : @"square.grid.2x2";
        color=tone(0x7b4ab9,0xc7a1ff);
    } else if ([address hasPrefix:@"file:"]) glyph=@"doc.fill";
    else if ([host isEqual:@"history"]) glyph=@"clock.arrow.circlepath";
    else if ([host isEqual:@"downloads"]) {
        glyph=@"arrow.down.circle"; color=tone(0x04776f,0x55d5b0);
    } else if ([host isEqual:@"settings"]) glyph=@"gearshape.fill";
    symbol(glyph,center,size*0.78,color);
}

@interface BrowsyFlippedView : NSView
@property(nonatomic) CGFloat divider;
@end
@implementation BrowsyFlippedView
- (BOOL)isFlipped {return YES;}
- (void)setDivider:(CGFloat)y {
    if (_divider!=y) {_divider=y;self.needsDisplay=YES;}
}
- (void)drawRect:(NSRect)dirty {
    if (_divider>0) {
        [tone(0xd7d8db,0x404043) setFill];
        NSRectFill(NSMakeRect(13,_divider,NSWidth(self.bounds)-26,1));
    }
}
@end

static NSPasteboardType const BrowsyDragType=@"com.browsy.desktop.sidebar-row";
typedef NS_ENUM(NSInteger,BrowsyDropMark) {BrowsyDropNone,BrowsyDropBefore,BrowsyDropAfter,BrowsyDropInside};
@class BrowsyRow;
@interface BrowsyRail ()
@property(nonatomic,readwrite) NSNumber *revision;
@property(nonatomic) NSArray<NSDictionary *> *windows;
@property(nonatomic,readwrite) NSDictionary *view;
@property(nonatomic) NSArray<NSDictionary *> *savedRows;
@property(nonatomic) NSArray<NSDictionary *> *folderCache;
@property(nonatomic) NSDictionary<NSNumber *,NSNumber *> *folderParents;
@property(nonatomic) NSInteger savedStart;
@property(nonatomic) NSScrollView *scroll;
@property(nonatomic) BrowsyFlippedView *list;
@property(nonatomic) NSMutableArray<BrowsyRow *> *buttons;
@property(nonatomic) NSMutableArray<BrowsyRow *> *footer;
@property(nonatomic) BOOL showCollapse;
@property(nonatomic) NSNumber *lastActive;
@property(nonatomic) CGFloat headerHeight;
@property(nonatomic) CGFloat scrollingHeaderHeight;
@property(nonatomic) NSRect coverage;
@property(nonatomic) BOOL layingOut;
@property(nonatomic) NSMutableDictionary<NSString *,BrowsyRow *> *reusable;
@property(nonatomic) NSMutableArray<BrowsyRow *> *offscreen;
@property(nonatomic,weak) BrowsyRow *dragSource;
- (NSDictionary *)commandForDrag:(NSDictionary *)source onto:(BrowsyRow *)button
                        fraction:(CGFloat)fraction mark:(BrowsyDropMark *)mark;
- (void)selectRow:(BrowsyRow *)sender;
- (void)openPage:(BrowsyRow *)sender inBackground:(BOOL)background;
- (void)contextForRow:(BrowsyRow *)row event:(NSEvent *)event;
@end

@interface BrowsyRow : NSButton <NSDraggingSource>
@property(nonatomic) BrowsyDropMark dropMark;
@property(nonatomic,weak) BrowsyRow *dropTarget;
@property(nonatomic) NSTimeInterval lastDragScroll;
@property(nonatomic,weak) BrowsyRail *rail;
@property(nonatomic,copy) NSString *kind;
@property(nonatomic,copy) NSString *icon;
@property(nonatomic,copy) NSString *compactTitle;
@property(nonatomic) BrowsyFavicon *favicon;
@property(nonatomic) NSDictionary *item;
@property(nonatomic) BOOL over;
@property(nonatomic) BOOL overClose;
@property(nonatomic) NSUInteger shortcut;
@property(nonatomic) NSUInteger tabIndex;
@end

@implementation BrowsyRow
- (BOOL)isFlipped {return YES;}
- (BOOL)acceptsFirstMouse:(NSEvent *)event {return YES;}
- (NSNumber *)tabInWindow:(id<BrowsyWindow>)win {
    return BrowsyResolveTab(win,_rail,_item);
}
- (BOOL)isClosePoint:(NSEvent *)event {
    if (event.window!=self.window || (event.type!=NSEventTypeLeftMouseUp &&
        event.type!=NSEventTypeMouseMoved && event.type!=NSEventTypeMouseEntered &&
        event.type!=NSEventTypeLeftMouseDown)) return NO;
    NSPoint p=[self convertPoint:event.locationInWindow fromView:nil];
    return NSPointInRect(p,self.bounds) && [_item[@"tab"] longLongValue] && ![_kind isEqual:@"favorite"]
        && ![_item[@"folder"] boolValue]
        && p.x > NSWidth(self.bounds)-31;
}
- (void)mouseEntered:(NSEvent *)event {
    _over=YES; _overClose=[self isClosePoint:event]; self.needsDisplay=YES;
}
- (void)mouseExited:(NSEvent *)event {
    _over=NO; _overClose=NO; self.needsDisplay=YES;
}
- (void)mouseMoved:(NSEvent *)event {
    BOOL close=[self isClosePoint:event];
    if (_overClose!=close) {_overClose=close;self.needsDisplay=YES;}
}
- (instancetype)initWithFrame:(NSRect)frame {
    if ((self=[super initWithFrame:frame])) {
        [self registerForDraggedTypes:@[BrowsyDragType]];
        // AppKit keeps this area aligned with the visible part of the row,
        // including while the divider moves or the list scrolls.
        [self addTrackingArea:[[NSTrackingArea alloc] initWithRect:NSZeroRect
            options:NSTrackingMouseEnteredAndExited|NSTrackingMouseMoved|NSTrackingActiveInKeyWindow|NSTrackingInVisibleRect
            owner:self userInfo:nil]];
    }
    return self;
}
- (void)mouseDown:(NSEvent *)down {
    if (down.modifierFlags & NSEventModifierFlagControl) {[_rail contextForRow:self event:down];return;}
    if (!_item) {[super mouseDown:down];return;}
    NSPoint start=down.locationInWindow;
    // Never close a replacement tab if a shortcut changes during a press.
    NSNumber *closing=[self isClosePoint:down] ? _item[@"tab"] : nil;
    self.highlighted=YES;
    while (self.window) {
        NSEvent *event=[self.window nextEventMatchingMask:NSEventMaskLeftMouseDragged|NSEventMaskLeftMouseUp];
        if (!event || event.type==NSEventTypeLeftMouseUp) {
            self.highlighted=NO;
            NSPoint end=[self convertPoint:event.locationInWindow fromView:nil];
            // Scrolling or resizing can move the close button or clip the
            // row under the header. Release on the same visible target.
            if (event.window && event.window==self.window && NSPointInRect(end,self.visibleRect) &&
                [self isClosePoint:event]==(closing!=nil)) {
                if (closing) {
                    if ([closing isEqual:[self tabInWindow:BrowsyFindWindow(_rail.windowID)]])
                        BrowsyClose(_rail.windowID,closing);
                } else if ((down.modifierFlags & NSEventModifierFlagCommand) &&
                         [_item[@"id"] longLongValue] && [_item[@"url"] length])
                    [_rail openPage:self inBackground:YES];
                else [self sendAction:self.action to:self.target];
            }
            return;
        }
        NSPoint current=event.locationInWindow;
        if (closing || hypot(current.x-start.x,current.y-start.y)<5) continue;
        self.highlighted=NO;
        // The pasteboard only carries a private marker. The model and all URLs
        // stay inside this window, and web content is never a drag destination.
        NSPasteboardItem *marker=[NSPasteboardItem new];
        [marker setString:@"row" forType:BrowsyDragType];
        NSDraggingItem *drag=[[NSDraggingItem alloc] initWithPasteboardWriter:marker];
        NSBitmapImageRep *bitmap=[self bitmapImageRepForCachingDisplayInRect:self.bounds];
        if (!bitmap) return;
        [self cacheDisplayInRect:self.bounds toBitmapImageRep:bitmap];
        NSImage *image=[[NSImage alloc] initWithSize:self.bounds.size];
        [image addRepresentation:bitmap];
        [drag setDraggingFrame:self.bounds contents:image];
        _rail.dragSource=self;
        [self beginDraggingSessionWithItems:@[drag] event:down source:self];
        return;
    }
    self.highlighted=NO;
}
- (NSDragOperation)draggingSession:(NSDraggingSession *)session sourceOperationMaskForDraggingContext:(NSDraggingContext)context {
    return context==NSDraggingContextWithinApplication ? NSDragOperationMove : NSDragOperationNone;
}
- (BOOL)ignoreModifierKeysForDraggingSession:(NSDraggingSession *)session {return YES;}
- (void)draggingSession:(NSDraggingSession *)session endedAtPoint:(NSPoint)point operation:(NSDragOperation)operation {
    _rail.dragSource=nil;
}
- (void)setDropMark:(BrowsyDropMark)mark {
    if (_dropMark!=mark) {_dropMark=mark;self.needsDisplay=YES;}
}
- (NSDictionary *)dropFor:(id<NSDraggingInfo>)info {
    self.dropTarget.dropMark=BrowsyDropNone;
    BrowsyRow *source=info.draggingSource;
    if (![source isKindOfClass:BrowsyRow.class] || !source.item || source.rail!=_rail) return nil;
    BrowsyRow *target=self;
    // Scrolling can move a different row under a stationary pointer before
    // AppKit changes destinations. Resolve both the marker and drop there.
    if (self.superview==_rail.list) {
        NSPoint point=[_rail.scroll.contentView convertPoint:info.draggingLocation fromView:nil];
        NSView *hit=[_rail.list hitTest:point];
        if (![hit isKindOfClass:BrowsyRow.class]) return nil;
        target=(BrowsyRow *)hit;
    }
    if (source==target || source.item==target.item) return nil;
    NSPoint p=[target convertPoint:info.draggingLocation fromView:nil];
    // The list can still hit a row clipped by the fixed header or footer.
    if (!NSPointInRect(p,target.visibleRect)) return nil;
    CGFloat fraction=[target.kind isEqual:@"favorite"] ? p.x/NSWidth(target.bounds) : p.y/NSHeight(target.bounds);
    BrowsyDropMark mark=BrowsyDropNone;
    NSDictionary *command=[_rail commandForDrag:source.item onto:target fraction:fraction mark:&mark];
    self.dropTarget=target;
    target.dropMark=command ? mark : BrowsyDropNone;
    return command;
}
- (NSDragOperation)draggingEntered:(id<NSDraggingInfo>)info {
    return [self dropFor:info] ? NSDragOperationMove : NSDragOperationNone;
}
- (NSDragOperation)draggingUpdated:(id<NSDraggingInfo>)info {
    BrowsyRow *source=info.draggingSource;
    if (self.superview==_rail.list && [source isKindOfClass:BrowsyRow.class] && source.rail==_rail && source.item) {
        _rail.dragSource=source;
        NSRect visible=_rail.scroll.documentVisibleRect;
        NSPoint p=[_rail.list convertPoint:info.draggingLocation fromView:nil];
        CGFloat edge=MIN(28,NSHeight(visible)/3);
        CGFloat depth=MIN(0,p.y-NSMinY(visible)-edge)+MAX(0,p.y-NSMaxY(visible)+edge);
        if (depth && NSPointInRect(p,visible)) {
            // Periodic AppKit callbacks continue when the pointer stops.
            // Scale by elapsed time so fast mice do not scroll faster.
            NSTimeInterval now=NSProcessInfo.processInfo.systemUptime;
            CGFloat elapsed=MIN(0.08,now-source.lastDragScroll);
            CGFloat delta=copysign(MAX(1,round(fabs(depth)*elapsed*24)),depth);
            [_rail.list scrollPoint:NSMakePoint(0,NSMinY(visible)+delta)];
            source.lastDragScroll=now;
        }
    }
    return [self draggingEntered:info];
}
- (BOOL)wantsPeriodicDraggingUpdates {return YES;}
- (void)draggingExited:(id<NSDraggingInfo>)info { self.dropTarget.dropMark=BrowsyDropNone; }
- (void)draggingEnded:(id<NSDraggingInfo>)info { self.dropTarget.dropMark=BrowsyDropNone; }
- (BOOL)performDragOperation:(id<NSDraggingInfo>)info {
    NSDictionary *command=[self dropFor:info];
    self.dropTarget.dropMark=BrowsyDropNone;
    if (!command) return NO;
    if ([command[@"op"] isEqual:@"reorder"])
        return BrowsyMoveTab(_rail.windowID, command[@"tab"], command[@"target"], [command[@"after"] boolValue]);
    BrowsyEdit(command);
    return YES;
}
- (void)rightMouseDown:(NSEvent *)event {[_rail contextForRow:self event:event];}
- (void)otherMouseDown:(NSEvent *)event {
    if (event.buttonNumber!=2) return;
    id<BrowsyWindow> win=BrowsyFindWindow(_rail.windowID);
    NSNumber *tab=[self tabInWindow:win];
    if (BrowsyFindTab(win,tab)) BrowsyClose(_rail.windowID,tab);
    else if ([_item[@"url"] length]) [_rail openPage:self inBackground:YES];
}
- (void)drawRect:(NSRect)dirty {
    NSRect r = self.bounds;
    CGFloat h=NSHeight(r),w=NSWidth(r),y=round(h/2);
    BOOL active=[_item[@"active"] boolValue];
    BOOL tile=[_kind isEqual:@"favorite"];
    if (active || _over || tile || self.highlighted) {
        BOOL dark=darkAppearance();
        BOOL hover=_over || self.highlighted;
        NSColor *glass=dark || (tile && !active && !hover) ? rgb(0xffffff) : rgb(0x14161a);
        CGFloat alpha=dark ? (active ? 0.17 : hover ? 0.116 : 0.077)
                           : (active ? 0.115 : hover ? 0.067 : 0.92);
        if (self.highlighted) alpha+=0.09;
        rounded(NSInsetRect(r,0,1),8,[glass colorWithAlphaComponent:MIN(1,alpha)]);
        if (active || (tile && !dark)) {
            NSBezierPath *edge=[NSBezierPath bezierPathWithRoundedRect:NSInsetRect(r,0.5,1.5) xRadius:7.5 yRadius:7.5];
            [[ink() colorWithAlphaComponent:0.095] setStroke];[edge stroke];
        }
    }
    if (_dropMark==BrowsyDropInside) {
        NSBezierPath *ring=[NSBezierPath bezierPathWithRoundedRect:NSInsetRect(r,1,2) xRadius:7 yRadius:7];
        [accent() setStroke];ring.lineWidth=1.5;[ring stroke];
    } else if (_dropMark!=BrowsyDropNone) {
        BOOL after=_dropMark==BrowsyDropAfter;
        NSRect line=tile ? NSMakeRect(after?w-2:0,5,2,h-10) : NSMakeRect(4,after?h-2:0,w-8,2);
        rounded(line,1,accent());
    }
    if (tile) {
        favicon(_item[@"url"],_favicon.image,NSMakePoint(round(w/2),y),20);
        if ([_item[@"tab"] longLongValue]) rounded(NSMakeRect(round(w/2)-2,h-6,4,2),1,accent());
        return;
    }
    if ([_kind isEqual:@"collapse"]) {
        symbol(_icon,NSMakePoint(16,y),14,ink());
        label(self.title,NSMakeRect(31,0,w-76,h),12,NSFontWeightMedium,ink());
        label(@"⇧⌘L",NSMakeRect(w-41,0,38,h),11,NSFontWeightMedium,muted());
        return;
    }
    if ([_kind isEqual:@"tool"]) {
        symbol(_icon,NSMakePoint(round(w/2),y),14,muted());
        return;
    }
    if ([_kind isEqual:@"window"]) {
        if (w<91) {
            label(self.title,NSMakeRect(4,0,w-18,h),12,NSFontWeightSemibold,ink());
            symbol(@"chevron.down",NSMakePoint(w-7,y),9,muted());
            return;
        }
        symbol(_icon,NSMakePoint(16,y),13,accent());
        label(self.title,NSMakeRect(32,0,w-53,h),13,NSFontWeightSemibold,ink());
        symbol(@"chevron.down",NSMakePoint(w-13,y),10,muted());
        return;
    }
    if ([_kind isEqual:@"new"]) {
        BOOL shortcut=w>=128;
        symbol(@"plus",NSMakePoint(17,y),13,muted());
        label(self.title,NSMakeRect(32,0,w-(shortcut ? 74 : 36),h),13,NSFontWeightRegular,muted());
        if (shortcut) label(@"⌘ T",NSMakeRect(w-36,0,33,h),11,NSFontWeightMedium,muted());
        return;
    }
    CGFloat indent = MIN([_item[@"depth"] integerValue]*15,MAX(w-115,0));
    BOOL folder=[_item[@"folder"] boolValue];
    if (folder) {
        symbol([_item[@"collapsed"] boolValue] ? @"chevron.right" : @"chevron.down",
               NSMakePoint(indent+11,y),9,muted());
        symbol(@"folder",NSMakePoint(indent+31,y),14,accent());
        label(self.title,NSMakeRect(indent+47,0,w-indent-58,h),13,NSFontWeightMedium,ink());
    } else {
        favicon(_item[@"url"],_favicon.image,NSMakePoint(indent+17,y),16);
        BOOL close=_over && [_item[@"tab"] longLongValue];
        CGFloat space=w-indent-(close?64:48);
        NSString *title=space<100 && _compactTitle ? _compactTitle : self.title;
        label(title,NSMakeRect(indent+34,0,space,h),
              13,active ? NSFontWeightMedium : NSFontWeightRegular,ink());
        if (close) {
            if (_overClose) rounded(NSMakeRect(w-25,y-10,20,20),6,[muted() colorWithAlphaComponent:0.24]);
            symbol(@"xmark",NSMakePoint(w-15,y),10,ink());
        } else if ([_item[@"loading"] boolValue] || ([_item[@"id"] longLongValue] && [_item[@"tab"] longLongValue])) {
            rounded(NSMakeRect(w-14,y-2,4,4),2,accent());
        }
    }
}
@end

static NSMenuItem *menuItem(NSMenu *menu,NSString *title,void (^action)(void));

@interface BrowsyMenuItem:NSMenuItem
@property(nonatomic,copy) void (^block)(void);
@end
@implementation BrowsyMenuItem
- (void)perform:(id)sender {if (_block) _block();}
@end
static NSMenuItem *menuItem(NSMenu *menu,NSString *title,void (^action)(void)) {
    BrowsyMenuItem *item=[[BrowsyMenuItem alloc] initWithTitle:title action:@selector(perform:) keyEquivalent:@""];
    item.block = action;
    item.target = item;
    [menu addItem:item];
    return item;
}
static NSString *windowLabel(NSDictionary *win,NSUInteger index) {
    NSString *name=win[@"name"];
    if (name.length) return name;
    return index ? [NSString stringWithFormat:@"Window %lu",(unsigned long)index+1] : @"Main";
}

static BOOL isWebAddress(NSString *address) {
    return [address hasPrefix:@"http://"] || [address hasPrefix:@"https://"];
}

// Chromium restores the editor or repository path, not the home URL that
// opened it. Keep ordinary tabs visible until the user selects the shortcut.
// A saved subpage or an ambiguous set of projects must keep its own identity.
static id<BrowsyTab> projectForHome(NSString *home, id<BrowsyWindow> win, NSArray *pages) {
    if (![home isEqual:@"https://github.com/"]) {
        NSURL *server=[NSURL URLWithString:home];
        if (![@[@"localhost",@"127.0.0.1",@"::1"] containsObject:server.host] ||
            ![server.path isEqual:@"/"] || server.query || server.fragment) return nil;
    }
    NSNumber *candidate=nil;
    // Only unclaimed live tabs from this window are eligible. Saved
    // addresses are normalized with a slash after the entire host and port.
    for (NSDictionary *page in pages) {
        if (![page[@"url"] hasPrefix:home]) continue;
        if (candidate) return nil;
        candidate=page[@"tab"];
    }
    id<BrowsyTab> tab=candidate ? BrowsyFindTab(win,candidate) : nil;
    NSString *address=tab.URL;
    if (![address hasPrefix:home]) return nil;
    if ([address isEqual:home]) return tab;
    // A duplicate can look unclaimed when the first copy fills a saved row.
    // Check just this candidate, including links inside closed folders.
    NSDictionary *match=BrowsyRequest(@{@"op":@"is_saved",@"url":address});
    return [match[@"saved"] isEqual:@NO] ? tab : nil;
}

// Use the same navigation, duplicate handling and saved binding for the
// keyboard and mouse, whether or not a native button is currently visible.
static void openRow(id<BrowsyWindow> win, NSDictionary *row, NSNumber *boundTab, NSArray *pages, BOOL background) {
    NSNumber *windowID=@(win.uniqueID.longLongValue);
    id<BrowsyTab> existing=BrowsyFindTab(win,boundTab);
    if (existing && !background) {BrowsySelectTab(win,existing);return;}
    if (![row[@"id"] longLongValue] || ![row[@"url"] length]) return;
    id<BrowsyTab> previous=background ? win.activeTab : nil;
    // Imported browser controls are actions. They must never hide an
    // unrelated live tab under a collapsed bookmark folder.
    if ([row[@"url"] isEqual:@"chrome://newtab/"] || [row[@"url"] isEqual:@"chrome://history/"]) {
        if ([row[@"url"] isEqual:@"chrome://newtab/"]) BrowsyOpen(windowID,nil);
        else if (background) BrowsyOpen(windowID,@"chrome://history/");
        else BrowsyShowPage(windowID,@"chrome://history/");
        if (previous) win.activeTab=previous;
        return;
    }
    id<BrowsyTab> tab=background ? nil : projectForHome(row[@"url"],win,pages);
    if (tab) win.activeTab=tab;
    else tab=BrowsyOpen(windowID,row[@"url"]);
    if (previous) win.activeTab=previous;
    // Bind before the next click, but always resolve that binding against
    // Chromium. This tab may leave the site before the first redraw.
    if (existing || !tab.uniqueID) return;
    NSNumber *tabID=@(tab.uniqueID.longLongValue);
    BrowsyEdit(@{@"op":@"bind",@"window":windowID,@"id":row[@"id"],@"tab":tabID});
}

BOOL BrowsySelectNumber(id<BrowsyWindow> win, NSArray<id<BrowsyTab>> *live, NSDictionary *view, NSUInteger digit) {
    NSArray *pins=view[@"favorites"];
    if (!pins.count || digit<1 || digit>9) return NO;
    if (digit<=pins.count) {
        NSDictionary *row=pins[digit-1];
        openRow(win,row,row[@"tab"],view[@"tabs"],NO);
        return YES;
    }
    // Pinned tabs have already used one slot. Keep the other live tabs in
    // Chromium order, even if their saved link is inside a closed folder.
    NSUInteger remaining=digit-pins.count;
    NSMutableSet *pinned=[NSMutableSet setWithCapacity:pins.count];
    for (NSDictionary *pin in pins) [pinned addObject:pin[@"tab"]];
    id<BrowsyTab> target=nil;
    for (id<BrowsyTab> tab in live) {
        if ([pinned containsObject:@(tab.uniqueID.longLongValue)]) continue;
        if (digit==9) target=tab;
        else if (!--remaining) { target=tab; break; }
    }
    if (target) BrowsySelectTab(win,target);
    return YES;
}

static void configureRow(BrowsyRow *button,NSString *kind,NSString *name,NSString *icon,NSDictionary *item) {
    if (![button.title isEqual:name]) {
        button.title=name;
        button.toolTip=name;
        button.accessibilityLabel=name;
    }
    if (![button.kind isEqual:kind] || (button.item!=item && ![button.item isEqual:item]) || button.icon!=icon) {
        // Only shorten an exact localhost:port label. Compute it once per
        // binding so a live resize keeps the full tooltip without reparsing.
        button.compactTitle=nil;
        if ([name hasPrefix:@"localhost:"] && [item[@"url"] length]) {
            NSURL *url=[NSURL URLWithString:item[@"url"]];
            if (url.port && [url.host isEqual:@"localhost"] &&
                [name isEqual:[NSString stringWithFormat:@"localhost:%@",url.port]])
                button.compactTitle=[name substringFromIndex:@"localhost".length];
        }
        NSString *address=item[@"url"];
        if (button.item[@"url"]!=address && ![button.item[@"url"] isEqual:address])
            button.favicon=[[BrowsyFavicon alloc] initWithURL:address view:button];
        else if (button.favicon && [button.item[@"loading"] boolValue] && ![item[@"loading"] boolValue])
            [BrowsyFavicon refresh];
        button.kind=kind;button.item=item;button.icon=icon;
        button.needsDisplay=YES;
    }
}

@implementation BrowsyRail
- (BOOL)isFlipped {return YES;}
- (void)viewDidUnhide {
    [super viewDidUnhide];
    [BrowsyFavicon refresh];
}
- (BOOL)isOpaque {return YES;}
- (BOOL)isAccessibilityElement {return YES;}
- (NSString *)accessibilityRole {return NSAccessibilityGroupRole;}
- (NSString *)accessibilityLabel {return @"Browsy sidebar";}
- (void)drawRect:(NSRect)dirty {
    [tone(0xf0f0f1,0x252527) setFill];
    NSRectFill(self.bounds);
    [tone(0xd7d8db,0x393a3d) setFill];
    NSRectFill(NSMakeRect(13,NSHeight(self.bounds)-45,NSWidth(self.bounds)-26,1));
}
- (instancetype)initWithFrame:(NSRect)frame {
    if ((self=[super initWithFrame:frame])) {
        _buttons=[NSMutableArray array]; _footer=[NSMutableArray array];
        _list=[[BrowsyFlippedView alloc] initWithFrame:NSZeroRect];
        _scroll=[[NSScrollView alloc] initWithFrame:NSZeroRect];
        _scroll.hasVerticalScroller=YES;
        _scroll.scrollerStyle=NSScrollerStyleOverlay;
        _scroll.autohidesScrollers=YES; _scroll.drawsBackground=NO;
        _scroll.documentView=_list;
        [self addSubview:_scroll];
        _scroll.contentView.postsBoundsChangedNotifications=YES;
        [NSNotificationCenter.defaultCenter addObserver:self selector:@selector(scrolled:)
            name:NSViewBoundsDidChangeNotification object:_scroll.contentView];
    }
    return self;
}
// Reuse live controls across title, loading and selection changes. Only the
// viewport and a small overscan area need NSButtons, even after a large import.
- (NSString *)keyFor:(NSString *)kind item:(NSDictionary *)item title:(NSString *)name {
    if ([kind isEqual:@"tab"]) return [@"t" stringByAppendingString:[item[@"tab"] stringValue]];
    if (item) return [@"s" stringByAppendingString:[item[@"id"] stringValue]];
    return [kind isEqual:@"tool"] ? name : kind;
}
- (BrowsyRow *)button:(NSString *)kind title:(NSString *)name icon:(NSString *)icon
            frame:(NSRect)frame item:(NSDictionary *)item footer:(BOOL)footer {
    BOOL fixed=footer || (_headerHeight>0 && ([kind isEqual:@"favorite"] ||
                 [kind isEqual:@"window"] || [kind isEqual:@"tool"]));
    if (!fixed && !NSIntersectsRect(_coverage,frame)) return nil;
    NSView *parent=fixed ? self : (NSView *)_list;
    NSString *key=[self keyFor:kind item:item title:name];
    BrowsyRow *button=_reusable[key];
    if (!button && _offscreen.count && [kind isEqual:@"saved"]) {
        button=_offscreen.lastObject;
        [_offscreen removeLastObject];
        button.over=NO;button.overClose=NO;button.lastDragScroll=0;
    }
    if (button) {
        [_reusable removeObjectForKey:key];
        if (!NSEqualRects(frame,button.frame)) button.frame=frame;
    } else {
        button=[[BrowsyRow alloc] initWithFrame:frame];
        button.bordered=NO;
        button.rail=self;button.target=self;button.action=@selector(selectRow:);
    }
    if (button.superview!=parent) [parent addSubview:button];
    configureRow(button,kind,name,icon,item);
    [(footer ? _footer : _buttons) addObject:button];
    return button;
}
- (NSString *)windowTitle {
    for (NSUInteger i=0;i<_windows.count;i++) {
        if ([_windows[i][@"window"] isEqual:_windowID] && (!_agent||i||[_windows[i][@"name"] length]))
            return windowLabel(_windows[i],i);
    }
    return _agent ? @"Agent" : @"Main";
}
- (void)updateWindows:(NSArray<NSDictionary *> *)windows {
    // Each sidebar can miss a change while collapsed or minimized. Compare
    // the shared immutable list with the last one this sidebar received.
    if (_windows==windows) return;
    _windows=windows;
    for (BrowsyRow *button in _buttons) {
        if (![button.kind isEqual:@"window"]) continue;
        NSString *name=[self windowTitle];
        if (![button.title isEqual:name]) {
            button.title=name;
            button.accessibilityLabel=name;
        }
        break;
    }
}
- (BOOL)shouldFollowSelection {
    for (BrowsyRow *row in _buttons) {
        if (![row.item[@"active"] boolValue]) continue;
        // A fixed favorite stays visible even when the list is far below it.
        // Keep that reading position when the header joins the scrolling list.
        if (row.superview==self) return NSMinY(_scroll.documentVisibleRect)<=0;
        return NSContainsRect(_scroll.documentVisibleRect,row.frame);
    }
    return NO;
}
// A navigation can leave the same live row in place. Reuse its index only
// after the model has resolved saved links, favorites and live tab order.
- (BOOL)canRefreshLiveTabs:(NSDictionary *)view {
    if (_layingOut || _dragSource || ![_view[@"selection"] isEqual:view[@"selection"]] ||
        ![_view[@"selected_item"] isEqual:view[@"selected_item"]] ||
        ![_view[@"selected_saved"] isEqual:view[@"selected_saved"]] ||
        ![_view[@"saved_count"] isEqual:view[@"saved_count"]] ||
        ![_view[@"favorites"] isEqual:view[@"favorites"]]) return NO;
    NSArray *from=_view[@"tabs"], *to=view[@"tabs"];
    if (from.count!=to.count) return NO;
    for (NSUInteger i=0;i<to.count;i++) {
        NSDictionary *a=from[i], *b=to[i];
        if (![a[@"tab"] isEqual:b[@"tab"]]) return NO;
    }
    return YES;
}
- (void)update:(NSDictionary *)view windows:(NSArray<NSDictionary *> *)windows {
    // Only a library edit or a change to the open/loading/selected state
    // of a saved row invalidates the current slice of the tree.
    NSMutableDictionary *next=[view mutableCopy];
    BOOL changed=![_revision isEqual:next[@"revision"]];
    _revision=next[@"revision"];
    [next removeObjectForKey:@"revision"];
    if (changed) {
        _savedRows=nil;
        _folderCache=nil;
        _folderParents=nil;
    } else if ([_view isEqual:next]) {
        [self updateWindows:windows];
        return;
    } else if ([self canRefreshLiveTabs:next]) {
        _view=next;
        [self updateWindows:windows];
        for (BrowsyRow *button in _buttons) {
            if (![button.kind isEqual:@"tab"]) continue;
            NSDictionary *item=next[@"tabs"][button.tabIndex];
            // Dragging, saving and drawing all read the current button item.
            if (![button.title isEqual:item[@"name"]] ||
                ![button.item[@"loading"] isEqual:item[@"loading"]] ||
                ![button.item[@"url"] isEqual:item[@"url"]])
                configureRow(button,@"tab",item[@"name"],nil,item);
        }
        return;
    }
    // The same tab can navigate into or away from a saved link or favorite.
    // Reveal it once at its new location, without following title changes.
    // Restoring earlier tabs can also move a live row without changing
    // its ID. Follow only a selection the user hasn't scrolled away from.
    if (![_view[@"selected_item"] isEqual:next[@"selected_item"]] ||
        ([_view[@"tabs"] count]!=[next[@"tabs"] count] && [self shouldFollowSelection])) _lastActive=nil;
    _view=next; _windows=windows;
    [self rebuild];
}
- (void)loadSavedFrom:(NSInteger)start to:(NSInteger)end {
    if (end<=start) return;
    if (start>=_savedStart && end<=_savedStart+(NSInteger)_savedRows.count) return;
    // Keep a few more rows on either side for trackpad and drag scrolling.
    _savedStart=MAX(0,start-12);
    NSDictionary *reply=BrowsyRequest(@{@"op":@"rows",@"window":_windowID,@"revision":_revision,
                                    @"start":@(_savedStart),@"count":@(end+12-_savedStart)});
    _savedRows=reply[@"rows"];
}
- (void)fitFrame:(NSRect)frame pageWidth:(CGFloat)width {
    // Narrowing the outer window alone can leave the page just a few
    // characters wide without changing the sidebar's frame at all.
    BOOL previous=_showCollapse;
    _showCollapse=width<150 && NSWidth(frame)>=340;
    if (!NSEqualRects(self.frame,frame)) self.frame=frame;
    else if (previous!=_showCollapse && _view) [self rebuild];
}
- (void)setFrameSize:(NSSize)size {
    // Keep a visible selection in reach if the list shrinks or the tiles
    // wrap. Leave a user who scrolled away at their current reading position.
    if (_view && !NSEqualSizes(self.bounds.size,size) && [self shouldFollowSelection]) _lastActive=nil;
    [super setFrameSize:size];
    if (!_scroll) return;
    if (_view) [self rebuild];
}
- (void)showSavedIndex:(NSUInteger)index {
    if (index>=[_view[@"saved_count"] unsignedIntegerValue]) return;
    // The target may have no NSButton yet. Scroll the virtual list to its
    // row, leaving room for the folder's first few children underneath.
    CGFloat top=MAX(0,_scrollingHeaderHeight+34*index-10);
    CGFloat bottom=MAX(0,NSHeight(_list.bounds)-NSHeight(_scroll.contentView.bounds));
    [_scroll.contentView scrollToPoint:NSMakePoint(0,MIN(top,bottom))];
    [_scroll reflectScrolledClipView:_scroll.contentView];
}
- (void)scrolled:(NSNotification *)notification {
    if (!_layingOut && _view && !NSContainsRect(_coverage,_scroll.contentView.bounds))
        [self layoutButtonsForScroll:YES];
}
- (NSInteger)columns {
    NSInteger columns=MAX(1,MIN(4,floor((NSWidth(self.bounds)-14)/40)));
    if (columns==3 && [_view[@"favorites"] count]==4) return 2;
    return columns;
}
- (CGFloat)tileHeight {
    return 49*ceil((CGFloat)[_view[@"favorites"] count]/[self columns]);
}
- (void)rebuild {
    _layingOut=YES;
    NSPoint offset=_scroll.contentView.bounds.origin;
    CGFloat w=NSWidth(self.bounds),h=NSHeight(self.bounds);
    // Keep the pinned sites and window switcher within reach. Let them
    // scroll with the list on a short window or with many rows of favorites.
    CGFloat available=MAX(0,h-47), header=12+[self tileHeight]+5+39;
    CGFloat fixed=header<=available/2 ? header : 0;
    // When favorites wrap, the header can change height as it moves
    // between the fixed area and the list. Anchor the first visible row.
    CGFloat savedY=header-fixed;
    if (offset.y>0) offset.y=MAX(0,offset.y+savedY-_scrollingHeaderHeight);
    _scrollingHeaderHeight=savedY;
    _headerHeight=fixed;
    _scroll.frame=NSMakeRect(0,fixed,w,available-fixed);
    NSInteger savedCount=[_view[@"saved_count"] integerValue];
    CGFloat tabsY=savedY+34*savedCount+11+35;
    _list.divider=savedCount ? tabsY-41 : 0;
    CGFloat total=tabsY+34*[_view[@"tabs"] count]+10;
    _list.frame=NSMakeRect(0,0,w,total);

    // A collapsed folder can stand in for the selected page. Its disclosure
    // changes neither the tab nor the bound link, preserving the scroll position.
    NSNumber *active=_view[@"selection"];
    if (active.longLongValue && ![_lastActive isEqual:active]) {
        for (NSString *section in @[@"favorites",@"saved",@"tabs"]) {
            NSUInteger index=NSNotFound;
            if ([section isEqual:@"saved"]) {
                id selected=_view[@"selected_saved"];
                if ([selected isKindOfClass:NSNumber.class]) index=[selected unsignedIntegerValue];
            } else {
                index=[_view[section] indexOfObjectPassingTest:^BOOL(NSDictionary *row, NSUInteger i, BOOL *stop) {
                    return [row[@"active"] boolValue];
                }];
            }
            if (index==NSNotFound) continue;
            BOOL tile=[section isEqual:@"favorites"];
            _lastActive=active;
            if (tile && fixed) break;
            CGFloat top=tile ? 12+49*(index/[self columns]) : ([section isEqual:@"saved"] ? savedY : tabsY)+34*index;
            CGFloat bottom=top+(tile ? 44:34);
            if (top<offset.y) offset.y=MAX(0,top-12);
            else if (bottom>offset.y+NSHeight(_scroll.bounds)) offset.y=bottom-NSHeight(_scroll.bounds)+10;
            break;
        }
    }
    [_scroll.contentView scrollToPoint:NSMakePoint(0,MIN(offset.y,MAX(0,total-NSHeight(_scroll.bounds))))];
    [_scroll reflectScrolledClipView:_scroll.contentView];
    _layingOut=NO;
    [self layoutButtonsForScroll:NO];
}
- (void)layoutButtonsForScroll:(BOOL)scrolling {
    _layingOut=YES;
    _coverage=NSInsetRect(_scroll.contentView.bounds,0,-88);
    _reusable=[NSMutableDictionary dictionary];
    if (scrolling) _offscreen=[NSMutableArray array];
    for (BrowsyRow *b in [_buttons arrayByAddingObjectsFromArray:_footer]) {
        // Only a scroll leaves row positions unchanged. Reassign controls
        // outside this viewport within the same pass, leaving any live
        // interaction attached to its original row.
        if (scrolling && [b.kind isEqual:@"saved"] && !NSIntersectsRect(_coverage,b.frame) &&
            b!=_dragSource && !b.dropMark && !b.dropTarget && !b.highlighted &&
            b!=b.window.firstResponder) {
            [b removeFromSuperview];
            [_offscreen addObject:b];
            continue;
        }
        _reusable[[self keyFor:b.kind item:b.item title:b.title]]=b;
    }
    [_buttons removeAllObjects];[_footer removeAllObjects];
    CGFloat w=NSWidth(self.bounds),h=NSHeight(self.bounds),y=12;
    NSArray *tiles=_view[@"favorites"];
    NSInteger cols=[self columns];
    CGFloat tileW=(w-20-6*(cols-1))/cols;
    NSInteger first=_headerHeight ? 0 : MAX(0,(NSInteger)floor((NSMinY(_coverage)-y)/49))*cols;
    for (NSInteger i=first; i<(NSInteger)tiles.count; ++i) {
        CGFloat tileY=y+49*(i/cols);
        if (!_headerHeight && tileY>NSMaxY(_coverage)) break;
        NSDictionary *tile=tiles[i];
        BrowsyRow *pin=[self button:@"favorite" title:tile[@"name"] icon:nil
               frame:NSMakeRect(round(10+(tileW+6)*(i%cols)),tileY,round(tileW),44) item:tile footer:NO];
        NSUInteger shortcut=i<9 ? i+1 : 0;
        if (pin && (pin.shortcut!=shortcut || (shortcut && [pin.toolTip isEqual:pin.title]))) {
            pin.shortcut=shortcut;
            pin.toolTip=shortcut ? [NSString stringWithFormat:@"%@  ⌘%lu",pin.title,shortcut] : pin.title;
        }
    }
    y+=[self tileHeight]+5;
    [self button:@"window" title:[self windowTitle] icon:_agent ? @"terminal.fill":@"rectangle.stack"
           frame:NSMakeRect(9,y,w-56,34) item:nil footer:NO].toolTip=@"Switch or rename windows";
    [self button:@"tool" title:@"New folder" icon:@"folder.badge.plus" frame:NSMakeRect(w-42,y,34,34) item:nil footer:NO];
    y+=39-_headerHeight;
    for (NSString *section in @[@"saved",@"tabs"]) {
        BOOL live=[section isEqual:@"tabs"];
        if (live) {
            y+=11;
            [self button:@"new" title:@"New Tab" icon:nil frame:NSMakeRect(9,y,w-18,34) item:nil footer:NO];
            y+=35;
        }
        NSInteger count=live ? (NSInteger)[_view[@"tabs"] count] : [_view[@"saved_count"] integerValue];
        NSInteger start=MAX(0,(NSInteger)floor((NSMinY(_coverage)-y)/34));
        NSInteger end=MIN(count,(NSInteger)ceil((NSMaxY(_coverage)-y)/34));
        if (!live) [self loadSavedFrom:start to:end];
        NSArray *rows=live ? _view[@"tabs"] : _savedRows;
        NSInteger offset=live ? 0 : _savedStart;
        for (NSInteger i=start;i<end && i-offset<(NSInteger)rows.count;++i) {
            NSDictionary *item=rows[i-offset];
            BrowsyRow *row=[self button:live ? @"tab":@"saved" title:item[@"name"] icon:nil
                                    frame:NSMakeRect(9,y+34*i,w-18,34) item:item footer:NO];
            if (live) row.tabIndex=i;
        }
        y+=34*count;
    }
    NSArray *tools=@[@[@"Downloads",@"arrow.down.circle"],@[@"History",@"clock.arrow.circlepath"],
                      @[@"Extensions",@"puzzlepiece.extension"],@[@"More",@"ellipsis.circle"]];
    CGFloat extra=_showCollapse ? 184 : 0;
    if (_showCollapse) {
        [self button:@"collapse" title:@"Collapse Sidebar" icon:@"sidebar.left"
               frame:NSMakeRect(8,h-40,extra,34) item:nil footer:YES];
    }
    CGFloat gap=(w-16-extra)/tools.count;
    for (NSUInteger i=0;i<tools.count;i++) {
        [self button:@"tool" title:tools[i][0] icon:tools[i][1]
               frame:NSMakeRect(round(8+extra+i*gap),h-40,round(gap),34) item:nil footer:YES];
    }
    for (BrowsyRow *b in _reusable.allValues) [b removeFromSuperview];
    _reusable=nil;
    _offscreen=nil;
    _layingOut=NO;
}
- (void)windowMenu:(BrowsyRow *)button {
    NSMenu *menu=[NSMenu new];
    for (NSUInteger i=0;i<_windows.count;i++) {
        NSNumber *identifier=_windows[i][@"window"];
        NSString *label=_agent && i==0 && ![_windows[i][@"name"] length] ? @"Agent" : windowLabel(_windows[i],i);
        NSMenuItem *item = menuItem(menu,label,^{BrowsyShowWindow(identifier);});
        if ([identifier isEqual:_windowID]) item.state=NSControlStateValueOn;
    }
    [menu addItem:NSMenuItem.separatorItem];
    menuItem(menu,@"Rename window…",^{
        id<BrowsyWindow> win=BrowsyFindWindow(self.windowID);
        NSString *name=BrowsyPrompt(@"Rename window",@"Window name",win.givenName,@"Save");
        if (name) {win.givenName=name;BrowsyRefresh();}
    });
    menuItem(menu,@"New window",^{BrowsyNewWindow();});
    [menu popUpMenuPositioningItem:nil atLocation:NSMakePoint(0,NSHeight(button.bounds)) inView:button];
}
- (void)selectRow:(BrowsyRow *)button {
    NSDictionary *row=button.item;
    if ([button.kind isEqual:@"new"]) {BrowsyOpen(_windowID,nil);return;}
    if ([button.kind isEqual:@"window"]) {[self windowMenu:button];return;}
    if ([button.kind isEqual:@"collapse"]) {BrowsyToggleSidebar(_windowID);return;}
    if ([button.kind isEqual:@"tool"]) {
        if ([button.title isEqual:@"New folder"]) {BrowsyNewFolder(@0);return;}
        NSDictionary *urls=@{@"Downloads":@"chrome://downloads/",@"History":@"chrome://history/",
                              @"Extensions":@"chrome://extensions/"};
        NSString *url=urls[button.title];
        if (url) BrowsyShowPage(_windowID,url);
        else [self more:button];
        return;
    }
    if ([row[@"folder"] boolValue]) {
        BrowsyEdit(@{@"op":@"toggle",@"id":row[@"id"]});return;
    }
    [self openPage:button inBackground:NO];
}
- (void)openPage:(BrowsyRow *)button inBackground:(BOOL)background {
    NSDictionary *row=button.item;
    id<BrowsyWindow> win=BrowsyFindWindow(_windowID);
    NSNumber *tab=[button tabInWindow:win];
    if (win) openRow(win,row,tab,_view[@"tabs"],background);
}
- (void)more:(BrowsyRow *)sender {
    NSMenu *menu=[NSMenu new];
    menuItem(menu,@"New window",^{BrowsyNewWindow();});
    menuItem(menu,@"New folder…",^{BrowsyNewFolder(@0);});
    [menu addItem:NSMenuItem.separatorItem];
    menuItem(menu,@"Chrome Web Store",^{BrowsyOpen(self.windowID,@"https://chromewebstore.google.com/");});
    menuItem(menu,@"Import browser data…",^{
        if (!BrowsyShowImport(self.windowID)) BrowsyShowPage(self.windowID,BrowsyImportURL);
    });
    menuItem(menu,@"Passwords",^{BrowsyShowPage(self.windowID,@"chrome://password-manager/settings");});
    menuItem(menu,@"Settings",^{BrowsyShowPage(self.windowID,BrowsySettingsURL);});
    [menu popUpMenuPositioningItem:nil atLocation:NSMakePoint(0,0) inView:sender];
}
- (void)viewDidHide {
    [super viewDidHide];
    _folderCache=nil;
    _folderParents=nil;
}
// A destination list can be much larger than the visible sidebar. Keep it
// out of the snapshots used for tab updates, scrolling and layout.
- (NSArray<NSDictionary *> *)folderDestinations {
    if (!_windowID || !_revision.unsignedLongLongValue || self.isHiddenOrHasHiddenAncestor ||
        !self.window.isVisible || self.window.isMiniaturized) return nil;
    if (!_folderCache) {
        NSDictionary *reply=BrowsyRequest(@{@"op":@"folders",@"window":_windowID,@"revision":_revision});
        _folderCache=reply[@"folders"];
    }
    return _folderCache;
}
- (BOOL)canMove:(NSDictionary *)source to:(NSNumber *)parent {
    if (![source[@"folder"] boolValue]) return YES;
    if ([parent isEqual:@1]) return NO;
    if ([parent isEqual:@0]) return YES;
    NSArray *folders=[self folderDestinations];
    if (!folders) return NO;
    // Check just the ancestors on each drag update, even in a wide tree.
    if (!_folderParents) {
        NSMutableDictionary *parents=[NSMutableDictionary dictionaryWithCapacity:folders.count];
        for (NSDictionary *folder in folders) parents[folder[@"id"]]=folder[@"parent"];
        _folderParents=parents;
    }
    if (!source[@"id"] || !_folderParents[source[@"id"]]) return NO;
    for (NSUInteger steps=0; parent && steps<folders.count; ++steps) {
        if ([parent isEqual:source[@"id"]]) return NO;
        parent=_folderParents[parent];
        if ([parent isEqual:@0]) return YES;
    }
    return NO;
}
// Dropping on the middle of a folder nests the row. Its top and bottom edges
// insert siblings instead. The same model commands drive the context menus.
- (NSDictionary *)commandForDrag:(NSDictionary *)source onto:(BrowsyRow *)button
                        fraction:(CGFloat)fraction mark:(BrowsyDropMark *)mark {
    NSDictionary *target=button.item;
    BOOL stored=[source[@"id"] longLongValue]!=0;
    BOOL live=[button.kind isEqual:@"tab"];
    BOOL tile=[button.kind isEqual:@"favorite"];
    BOOL root=[button.kind isEqual:@"new"] || [button.kind isEqual:@"window"];
    if (!root && !target) return nil;
    if (live && stored) return nil;
    if (!stored && !live && !isWebAddress(source[@"url"])) return nil;
    NSNumber *parent=target[@"parent"];
    id before=NSNull.null;
    if (root) {
        parent=@0;
        *mark=BrowsyDropInside;
    } else if ([target[@"folder"] boolValue] && fraction>=0.24 && fraction<=0.76) {
        parent=target[@"id"];
        *mark=BrowsyDropInside;
    } else {
        BOOL after=fraction>0.5;
        *mark=after ? BrowsyDropAfter : BrowsyDropBefore;
        if (live) return @{@"op":@"reorder",@"tab":source[@"tab"],@"target":target[@"tab"],@"after":@(after)};
        if (!after) before=target[@"id"];
        else if (!tile) before=target[@"next"] ?: NSNull.null;
        else {
            NSArray *section=_view[@"favorites"];
            NSUInteger index=[section indexOfObject:target];
            if (index==NSNotFound) return nil;
            for (NSUInteger i=index+1;i<section.count;++i) {
                if ([section[i][@"parent"] isEqual:parent]) {before=section[i][@"id"];break;}
            }
        }
    }
    if (![self canMove:source to:parent]) return nil;
    if (stored) return @{@"op":@"move",@"id":source[@"id"],@"parent":parent,@"before":before};
    // A drop below the last row has no next sibling. Distinguish it
    // from saving into the folder without picking a position.
    return @{@"op":@"add",@"window":_windowID,@"tab":source[@"tab"],@"name":source[@"name"],
             @"url":source[@"url"],@"parent":parent,@"before":before,
             @"append":*mark==BrowsyDropAfter && before==NSNull.null ? @YES : @NO};
}
- (void)saveRow:(NSDictionary *)row in:(NSNumber *)parent {
    if ([row[@"id"] longLongValue]) {
        BrowsyEdit(@{@"op":@"move",@"id":row[@"id"],@"parent":parent});
    } else {
        BrowsyEdit(@{@"op":@"add",@"name":row[@"name"],@"url":row[@"url"],
                 @"parent":parent,@"window":_windowID,@"tab":row[@"tab"]});
    }
}
- (NSMenu *)destinationMenuForRow:(NSDictionary *)row {
    BOOL saved=[row[@"id"] longLongValue]!=0;
    if (!saved && !isWebAddress(row[@"url"])) return nil;
    NSArray *destinations=[self folderDestinations];
    if (!destinations) return nil;
    NSMenu *folders=[NSMenu new];
    if (!saved || [row[@"parent"] longLongValue]) menuItem(folders,@"Sidebar",^{[self saveRow:row in:@0];});
    // Rust lists every folder in depth-first order, including collapsed
    // descendants. Skip the source's whole subtree in one pass.
    NSInteger skipDepth=-1;
    for (NSDictionary *f in destinations) {
        NSInteger depth=[f[@"depth"] integerValue];
        if (skipDepth>=0) {
            if (depth>skipDepth) continue;
            skipDepth=-1;
        }
        if ([f[@"id"] isEqual:row[@"id"]]) {
            skipDepth=depth;
            continue;
        }
        if ([f[@"id"] isEqual:row[@"parent"]]) continue;
        NSMenuItem *option=menuItem(folders,f[@"name"],^{[self saveRow:row in:f[@"id"]];});
        option.indentationLevel=depth;
    }
    return folders.numberOfItems ? folders : nil;
}
- (void)contextForRow:(BrowsyRow *)button event:(NSEvent *)event {
    NSDictionary *row=button.item;
    if (!row) {[self more:button];return;}
    NSMenu *menu=[NSMenu new];
    BOOL folder=[row[@"folder"] boolValue], saved=[row[@"id"] longLongValue]!=0;
    BOOL web=isWebAddress(row[@"url"]);
    NSNumber *openTab=nil;
    if (folder) {
        menuItem(menu,@"New subfolder…",^{BrowsyNewFolder(row[@"id"]);});
        id<BrowsyTab> current=BrowsyFindWindow(_windowID).activeTab;
        if (isWebAddress(current.URL)) {
            menuItem(menu,@"Save current tab here",^{
                BrowsyEdit(@{@"op":@"add",@"name":current.title.length ? current.title:current.URL,@"url":current.URL,
                         @"parent":row[@"id"],@"window":self.windowID,@"tab":@(current.uniqueID.longLongValue)});
            });
        }
    } else {
        if (web) menuItem(menu,saved ? @"Open saved address in new tab":@"Open in new tab",^{BrowsyOpen(self.windowID,row[@"url"]);});
        id<BrowsyWindow> win=BrowsyFindWindow(_windowID);
        openTab=[button tabInWindow:win];
        NSString *address=BrowsyFindTab(win,openTab).URL ?: row[@"url"];
        menuItem(menu,@"Copy address",^{
            [NSPasteboard.generalPasteboard clearContents];
            [NSPasteboard.generalPasteboard setString:address forType:NSPasteboardTypeString];
        });
        if (web && ![row[@"parent"] isEqual:@1]) menuItem(menu,@"Add to favorites",^{[self saveRow:row in:@1];});
    }
    if (saved) {
        menuItem(menu,@"Rename…",^{
            NSString *name=BrowsyPrompt(@"Rename",@"Name",row[@"name"],@"Save");
            if (name.length) BrowsyEdit(@{@"op":@"rename",@"id":row[@"id"],@"name":name});
        });
    }
    NSMenu *folders=[self destinationMenuForRow:row];
    if (folders) {
        NSMenuItem *dest=[menu addItemWithTitle:saved ? @"Move to":@"Save in" action:nil keyEquivalent:@""];
        dest.submenu=folders;
    }
    if (openTab.longLongValue) menuItem(menu,@"Close tab",^{BrowsyClose(self.windowID,openTab);});
    if (saved) {
        [menu addItem:NSMenuItem.separatorItem];
        menuItem(menu,folder ? @"Dissolve folder":@"Remove from sidebar",^{BrowsyEdit(@{@"op":@"remove",@"id":row[@"id"]});});
    }
    [NSMenu popUpContextMenu:menu withEvent:event forView:button.window ? (NSView *)button : self];
}
@end
