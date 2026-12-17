// Use the same JSON boundary as Browser.m. This callback replaces the engine.
#import <Foundation/Foundation.h>
#include <stdbool.h>
#include <time.h>

extern int browsy_start(int (*enter)(int,const char **,void *,bool),void (*report)(const char *));
extern char *browsy_request(void *sidebar,const void *bytes,size_t size);
extern void browsy_release(char *text);

static void fail(const char *message) {
    fprintf(stderr,"%s\n",message);
    exit(1);
}

static NSDictionary *request(void *model,NSDictionary *command,size_t *bytes) {
    NSData *encoded=[NSJSONSerialization dataWithJSONObject:command options:0 error:nil];
    char *result=browsy_request(model,encoded.bytes,encoded.length);
    if (!result) fail("No sidebar reply");
    NSData *reply=[NSData dataWithBytesNoCopy:result length:strlen(result) freeWhenDone:NO];
    if (bytes) *bytes+=reply.length;
    NSDictionary *output=[NSJSONSerialization JSONObjectWithData:reply options:0 error:nil];
    browsy_release(result);
    if (!output || output[@"error"]) fail("Sidebar request failed");
    return output;
}

static NSDictionary *window(int number) {
    NSMutableArray *tabs=[NSMutableArray array];
    for (int i=0;i<4;++i) {
        [tabs addObject:@{@"tab":@(100*number+i),@"name":@(i).stringValue,@"active":@((BOOL)(i==0)),
                          @"url":[NSString stringWithFormat:@"https://task.invalid/%d",i]}];
    }
    return @{@"op":@"view",@"window":@(number),@"tabs":tabs,@"revision":@0};
}

static int measure(int argc,const char **argv,void *model,bool agent) {
    if (!agent || !model) fail("Expected a disposable sidebar");
    @autoreleasepool {
        NSArray *windows=@[window(1),window(2)];
        NSUInteger expected=strtoul(getenv("BROWSY_FOLDERS"),NULL,10);
        BOOL baseline=getenv("BROWSY_BASELINE")!=NULL;
        for (int sample=0;sample<33;++sample) @autoreleasepool {
            size_t bytes=0;
            uint64_t start=clock_gettime_nsec_np(CLOCK_UPTIME_RAW);
            NSDictionary *first=request(model,windows[0],&bytes);
            NSDictionary *second=request(model,windows[1],&bytes);
            uint64_t elapsed=clock_gettime_nsec_np(CLOCK_UPTIME_RAW)-start;
            for (int i=0;i<2;++i) {
                NSDictionary *view=i ? second : first;
                NSNumber *identifier=windows[i][@"window"];
                if ([view[@"saved_count"] intValue]!=1 || [view[@"tabs"] count]!=4 ||
                    ![view[@"revision"] unsignedLongLongValue]) fail("Unexpected sidebar view");
                // Earlier versions included the whole tree. Check the new
                // request only after the last sample so it cannot warm the run.
                NSArray *folders=view[@"folders"];
                if (folders && !baseline) fail("Current view sent every folder");
                if (!folders && sample==32) {
                    folders=request(model,@{@"op":@"folders",@"window":identifier,
                                            @"revision":view[@"revision"]},NULL)[@"folders"];
                }
                if ((folders || sample==32) && folders.count!=expected) fail("Wrong folder count");
                request(model,@{@"op":@"forget",@"window":identifier},NULL);
            }
            printf("%d %zu %llu\n",sample,bytes,(unsigned long long)elapsed);
        }
    }
    return 0;
}

int main(int argc,char **argv) {
    if (argc!=3 || strcmp(argv[1],"--agent") || !getenv("HOME") || strcmp(argv[2],getenv("HOME")) ||
        !getenv("TMPDIR") || !getenv("BROWSY_FOLDERS")) fail("Run tests/sidebar-views.py");
    return browsy_start(measure,fail);
}
