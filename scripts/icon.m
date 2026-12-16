// Use the same full-color artwork in Finder, the Dock and the browser.
#import <Cocoa/Cocoa.h>

static BOOL render(NSImage *mark, NSImage *tiny, NSInteger px, NSString *file) {
    NSBitmapImageRep *bitmap = [[NSBitmapImageRep alloc] initWithBitmapDataPlanes:NULL
        pixelsWide:px pixelsHigh:px bitsPerSample:8 samplesPerPixel:4 hasAlpha:YES
        isPlanar:NO colorSpaceName:NSCalibratedRGBColorSpace bytesPerRow:0 bitsPerPixel:0];
    NSGraphicsContext *ctx = [NSGraphicsContext graphicsContextWithBitmapImageRep:bitmap];
    [NSGraphicsContext saveGraphicsState];
    NSGraphicsContext.currentContext = ctx;
    if (px == 16) {
        // Keep the eyes and folded corner on whole pixels in the smallest icon.
        [tiny drawInRect:NSMakeRect(0,0,16,16)];
    } else {
        CGFloat scale=px/1024.;
        NSRect rect=NSMakeRect(100*scale,100*scale,824*scale,824*scale);
        [NSGraphicsContext saveGraphicsState];
        if (px >= 64) {
            NSShadow *shadow=[NSShadow new];
            shadow.shadowOffset=NSMakeSize(0,-13*scale);
            shadow.shadowBlurRadius=20*scale;
            shadow.shadowColor=[NSColor colorWithWhite:0 alpha:0.32];
            [shadow set];
        }
        ctx.imageInterpolation=NSImageInterpolationHigh;
        [mark drawInRect:rect];
        [NSGraphicsContext restoreGraphicsState];
        if (px >= 64) {
            NSBezierPath *rim=[NSBezierPath bezierPathWithRoundedRect:NSInsetRect(rect,2*scale,2*scale)
                                                              xRadius:186*scale yRadius:186*scale];
            [rim setLineWidth:4*scale];
            [[NSColor colorWithWhite:1 alpha:0.15] setStroke];
            [rim stroke];
        }
    }
    [NSGraphicsContext restoreGraphicsState];
    return [[bitmap representationUsingType:NSBitmapImageFileTypePNG properties:@{}] writeToFile:file atomically:YES];
}

// Chromium uses different canvases for its compact and large titles, and
// even between light and dark modes. Match each resource's native pixels.
static BOOL renderTitle(NSString *file, NSInteger width, NSInteger height, BOOL dark) {
    NSBitmapImageRep *bitmap = [[NSBitmapImageRep alloc] initWithBitmapDataPlanes:NULL
        pixelsWide:width pixelsHigh:height bitsPerSample:8 samplesPerPixel:4 hasAlpha:YES
        isPlanar:NO colorSpaceName:NSCalibratedRGBColorSpace bytesPerRow:0 bitsPerPixel:0];
    NSGraphicsContext *ctx = [NSGraphicsContext graphicsContextWithBitmapImageRep:bitmap];
    if (!ctx) return NO;
    [NSGraphicsContext saveGraphicsState];
    NSGraphicsContext.currentContext = ctx;
    [[NSColor clearColor] setFill];
    NSRectFillUsingOperation(NSMakeRect(0,0,width,height), NSCompositingOperationCopy);
    NSString *name=@"Browsy";
    CGFloat size=height * .8;
    NSDictionary *attributes=nil;
    NSSize bounds;
    for (;;) {
        attributes=@{NSFontAttributeName:[NSFont systemFontOfSize:size weight:NSFontWeightBold],
                     NSForegroundColorAttributeName:[NSColor colorWithWhite:dark ? .97 : .09 alpha:1],
                     NSKernAttributeName:@(-.035 * size)};
        bounds=[name sizeWithAttributes:attributes];
        if ((bounds.width<=width-2 && bounds.height<=height) || size<2) break;
        size-=.25;
    }
    [name drawAtPoint:NSMakePoint(floor((width-bounds.width)/2.),floor((height-bounds.height)/2.))
       withAttributes:attributes];
    [NSGraphicsContext restoreGraphicsState];
    return [[bitmap representationUsingType:NSBitmapImageFileTypePNG properties:@{}] writeToFile:file atomically:YES];
}

int main(int argc,const char **argv) {
    @autoreleasepool {
        if (argc!=3) return 1;
        NSImage *mark = [[NSImage alloc] initWithContentsOfFile:@"extension/mark.svg"];
        NSImage *tiny = [[NSImage alloc] initWithContentsOfFile:@"Resources/mark16.svg"];
        if (!mark || !tiny) return 2;
        NSString *dir = @(argv[1]);
        for (NSNumber *n in @[@16,@32,@128,@256,@512]) {
            for (int scale=1;scale<=2;scale++) {
                NSString *name=[NSString stringWithFormat:@"icon_%@x%@%@.png",n,n,scale==2?@"@2x":@""];
                if (!render(mark,tiny,n.integerValue*scale,[dir stringByAppendingPathComponent:name])) return 3;
            }
        }
        for (NSNumber *n in @[@16,@48,@128]) {
            NSString *name=[NSString stringWithFormat:@"icon%@.png",n];
            if (!render(mark,tiny,n.integerValue,[@(argv[2]) stringByAppendingPathComponent:name])) return 4;
        }
        NSDictionary *titles=@{@"light":@[@70,@22], @"dark":@[@70,@22],
                               @"light@2x":@[@142,@44], @"dark@2x":@[@126,@39],
                               @"large-light":@[@154,@48], @"large-dark":@[@184,@58],
                               @"large-light@2x":@[@309,@96], @"large-dark@2x":@[@368,@114]};
        for (NSString *variant in titles) {
            NSString *file=[NSString stringWithFormat:@"Browsy-%@.png",variant];
            NSArray<NSNumber *> *dims=titles[variant];
            if (!renderTitle([dir.stringByDeletingLastPathComponent stringByAppendingPathComponent:file],
                             dims[0].integerValue,dims[1].integerValue,[variant containsString:@"dark"])) return 5;
        }
    }
    return 0;
}
