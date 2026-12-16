// Apple silicon. Account for an isolated browser and every descendant, even
// helpers not in DevTools' process list. Never inspect page or profile data.
#include <libproc.h>
#include <mach/mach_time.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/resource.h>
#include <sys/sysctl.h>

typedef struct {
    unsigned long long count, bytes, ticks;
} Counters;
typedef struct {
    Counters total, browser, renderer, other;
    pid_t renderers[256];
} Tree;

static void add(Counters *out, struct rusage_info_v2 *usage) {
    out->count++;
    out->bytes += usage->ri_phys_footprint;
    out->ticks += usage->ri_user_time + usage->ri_system_time;
}

// Retry a snapshot if a process disappears or a parent reaps a child between
// enumeration and reading the counters. A partial tree is never a good result.
static int measure(Tree *tree, pid_t pid, int depth) {
    struct rusage_info_v2 first, last;
    pid_t children[128];
    if (depth > 12 || tree->total.count >= 256 ||
        proc_pid_rusage(pid, RUSAGE_INFO_V2, (rusage_info_t *)&first)) return 0;
    int n = proc_listchildpids(pid, children, sizeof(children));
    if (n < 0 || n >= (int)(sizeof(children)/sizeof(*children))) return 0;
    for (int i = 0; i < n; ++i)
        if (!measure(tree, children[i], depth + 1)) return 0;
    if (proc_pid_rusage(pid, RUSAGE_INFO_V2, (rusage_info_t *)&last) ||
        first.ri_proc_start_abstime != last.ri_proc_start_abstime ||
        first.ri_child_user_time != last.ri_child_user_time ||
        first.ri_child_system_time != last.ri_child_system_time) return 0;
    char name[PROC_PIDPATHINFO_MAXSIZE] = {0};
    proc_pidpath(pid, name, sizeof(name));
    char *base = strrchr(name, '/');
    if (!base) base = name;
    // GPU and utility processes can share one generic helper executable.
    Counters *group = !depth ? &tree->browser :
        strstr(base,"Renderer)") ? &tree->renderer : &tree->other;
    if (tree->total.count >= 256) return 0;
    if (group == &tree->renderer) tree->renderers[group->count] = pid;
    add(group, &last);
    add(&tree->total, &last);
    // XNU rolls the cumulative CPU time of reaped descendants into the
    // parent's child counters. The exited processes no longer consume RAM.
    tree->total.ticks += last.ri_child_user_time + last.ri_child_system_time;
    return 1;
}

static void printCounters(Counters counters, double ms) {
    printf("\"count\":%llu,\"bytes\":%llu,\"cpuMs\":%.6f",
        counters.count, counters.bytes, counters.ticks * ms);
}

int main(int argc, char **argv) {
    if (argc != 2 && !(argc == 3 && !strcmp(argv[2],"--renderers"))) return 2;
    char *end = NULL;
    long root = strtol(argv[1], &end, 10);
    if (*end || root < 2 || root > INT32_MAX) return 2;
    mach_timebase_info_data_t timebase;
    if (mach_timebase_info(&timebase) != KERN_SUCCESS) return 2;
    double ms = (double)timebase.numer / timebase.denom / 1000000.0;
    for (int attempt = 0; attempt < 4; ++attempt) {
        Tree tree = {0};
        if (!measure(&tree, (pid_t)root, 0)) continue;
        int pressure = 0;
        size_t size = sizeof(pressure);
        if (sysctlbyname("kern.memorystatus_vm_pressure_level", &pressure, &size, NULL, 0)) return 2;
        printf("{\"pressure\":%d,", pressure);
        if (argc == 3) {
            printf("\"renderers\":[");
            for (size_t i = 0; i < tree.renderer.count; i++)
                printf("%s%d", i ? "," : "", tree.renderers[i]);
            printf("],");
        }
        printCounters(tree.total, ms);
        printf(",\"browser\":{"); printCounters(tree.browser, ms);
        printf("},\"renderer\":{"); printCounters(tree.renderer, ms);
        printf("},\"other\":{"); printCounters(tree.other, ms);
        puts("}}");
        return 0;
    }
    return 1;
}
