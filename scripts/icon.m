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
    }
    return 0;
}
