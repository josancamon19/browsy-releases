// Render a single scalable, monochrome mark for Finder, the Dock and new tabs.
#import <Cocoa/Cocoa.h>

static BOOL render(NSImage *mark, NSInteger px, NSString *file) {
    NSBitmapImageRep *bitmap = [[NSBitmapImageRep alloc] initWithBitmapDataPlanes:NULL
        pixelsWide:px pixelsHigh:px bitsPerSample:8 samplesPerPixel:4 hasAlpha:YES
        isPlanar:NO colorSpaceName:NSCalibratedRGBColorSpace bytesPerRow:0 bitsPerPixel:0];
    NSGraphicsContext *ctx = [NSGraphicsContext graphicsContextWithBitmapImageRep:bitmap];
    [NSGraphicsContext saveGraphicsState];
    NSGraphicsContext.currentContext = ctx;
    CGContextScaleCTM(ctx.CGContext,px/1024.,px/1024.);
    NSRect rect=NSMakeRect(100,100,824,824);
    NSBezierPath *shape=[NSBezierPath bezierPathWithRoundedRect:rect xRadius:188 yRadius:188];
    [NSGraphicsContext saveGraphicsState];
    NSShadow *shadow = [NSShadow new];
    shadow.shadowOffset = NSMakeSize(0,-13);
    shadow.shadowBlurRadius = 20;
    shadow.shadowColor = [NSColor colorWithWhite:0 alpha:0.32];
    [shadow set];
    [NSColor.blackColor setFill];
    [shape fill];
    [NSGraphicsContext restoreGraphicsState];
    NSGradient *gradient=[[NSGradient alloc] initWithStartingColor:[NSColor colorWithWhite:0.22 alpha:1]
        endingColor:[NSColor colorWithWhite:0.06 alpha:1]];
    [gradient drawInBezierPath:shape angle:-90];
    [shape setLineWidth:5];
    [[NSColor colorWithWhite:1 alpha:0.2] setStroke];
    [shape stroke];
    // A centered 12-pixel canvas keeps the mark sharp at 16 px.
    CGFloat width=px<64?768:672;
    CGFloat inset=(1024-width)/2;
    [mark drawInRect:NSMakeRect(inset,inset,width,width)];
    [NSGraphicsContext restoreGraphicsState];
    return [[bitmap representationUsingType:NSBitmapImageFileTypePNG properties:@{}] writeToFile:file atomically:YES];
}

int main(int argc,const char **argv) {
    @autoreleasepool {
        if (argc!=3) return 1;
        NSImage *mark = [[NSImage alloc] initWithContentsOfFile:@"extension/mark.svg"];
        if (!mark) return 2;
        NSString *dir = @(argv[1]);
        for (NSNumber *n in @[@16,@32,@128,@256,@512]) {
            for (int scale=1;scale<=2;scale++) {
                NSString *name=[NSString stringWithFormat:@"icon_%@x%@%@.png",n,n,scale==2?@"@2x":@""];
                if (!render(mark,n.integerValue*scale,[dir stringByAppendingPathComponent:name])) return 3;
            }
        }
        for (NSNumber *n in @[@16,@48,@128]) {
            NSString *name=[NSString stringWithFormat:@"icon%@.png",n];
            if (!render(mark,n.integerValue,[@(argv[2]) stringByAppendingPathComponent:name])) return 4;
        }
    }
    return 0;
}
