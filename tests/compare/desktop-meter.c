// One read-only snapshot of a browser's resource coalition on the hosted runner.
// desktop-meter PID Browsy|Chrome|Safari. No arguments, content or paths exported.
#if !defined(__APPLE__) || !defined(__arm64__)
#error "desktop-meter requires Apple silicon"
#endif

#include <dlfcn.h>
#include <errno.h>
#include <inttypes.h>
#include <libproc.h>
#include <mach/mach_time.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/resource.h>
#include <sys/sysctl.h>
#include <sys/utsname.h>
#include <unistd.h>

// macOS 15 XNU bsd/sys/proc_info_private.h and osfmk/mach/coalition.h.
// The resource ID is slot zero. coalition_info_resource_usage copies at most
// the requested prefix. Its CPU time includes tasks that have already exited.
#ifndef PROC_PIDCOALITIONINFO
#define PROC_PIDCOALITIONINFO 20
#endif
typedef struct { uint64_t started, exited, nonempty, ticks; } Usage;
typedef int (*ReadUsage)(uint64_t, Usage *, size_t);
typedef struct {
    Usage usage;
    uint64_t bytes;
    unsigned count, renderers;
} Sample;

static int envIs(const char *key, const char *value) {
    const char *actual = getenv(key);
    return actual && !strcmp(actual, value);
}

static int hosted(void) {
    const char *workflow = getenv("GITHUB_WORKFLOW_REF"), *temp = getenv("RUNNER_TEMP");
    struct utsname os;
    return getuid() && getuid() == geteuid() && !uname(&os) &&
        !strcmp(os.sysname, "Darwin") && !strncmp(os.release, "24.", 3) &&
        envIs("GITHUB_ACTIONS", "true") && envIs("RUNNER_ENVIRONMENT", "github-hosted") &&
        envIs("RUNNER_OS", "macOS") && envIs("RUNNER_ARCH", "ARM64") &&
        envIs("GITHUB_JOB", "desktop") && temp && *temp == '/' &&
        workflow && strstr(workflow, "/.github/workflows/desktop-benchmark.yml@");
}

static uint64_t resourceID(pid_t pid) {
    struct { uint64_t ids[2], reserved[3]; } info = {0};
    return proc_pidinfo(pid, PROC_PIDCOALITIONINFO, 0, &info, sizeof(info)) == (int)sizeof(info)
        ? info.ids[0] : 0;
}

static int counters(pid_t pid, struct rusage_info_v2 *out) {
    return !proc_pid_rusage(pid, RUSAGE_INFO_V2, (rusage_info_t *)out) &&
        out->ri_proc_start_abstime && !out->ri_proc_exit_abstime;
}

static int renderer(const char *name, const char *app) {
    if (!strcmp(app, "Safari")) {
        const char prefix[] = "com.apple.WebKit.WebContent";
        return !strncmp(name, prefix, sizeof(prefix)-1) &&
            (!name[sizeof(prefix)-1] || name[sizeof(prefix)-1] == '.');
    }
    return !strcmp(app, "Browsy") ?
        (!strcmp(name, "Brave Browser Helper (Renderer)") ||
         !strcmp(name, "Brave Browser Helper (Aperitif Renderer)")) :
        (!strcmp(name, "Google Chrome Helper (Renderer)") ||
         !strcmp(name, "Google Chrome Helper (Aperitif Renderer)"));
}

static const char *measure(Sample *out, pid_t root, uint64_t start, const char *app,
                           uint64_t id, ReadUsage readUsage, int *identityError) {
    Usage before = {0};
    if (readUsage(id, &before, sizeof(before))) return "cannot read coalition CPU";
    pid_t pids[4096];
    int bytes = proc_listpids(PROC_UID_ONLY, getuid(), pids, sizeof(pids));
    if (bytes <= 0 || bytes >= (int)sizeof(pids) || bytes % sizeof(pid_t))
        return "incomplete user process list";
    char bundle[64];
    snprintf(bundle, sizeof(bundle), "/%s.app/Contents/", app);
    int found = 0;
    for (size_t i = 0; i < (size_t)bytes / sizeof(pid_t); ++i) {
        pid_t pid = pids[i];
        if (pid < 2) continue;
        if (resourceID(pid) != id) continue;
        if (out->count >= 256) return "too many browser processes";

        // Only inspect members of the requested browser's resource coalition.
        // Launchd can parent WebKit's XPC helpers outside Safari's process tree.
        char path[PROC_PIDPATHINFO_MAXSIZE];
        struct rusage_info_v2 usage;
        if (proc_pidpath(pid, path, sizeof(path)) <= 0 || !counters(pid, &usage) ||
            !usage.ri_phys_footprint || resourceID(pid) != id)
            return "browser member changed or its footprint was inaccessible";
        const char *name = strrchr(path, '/');
        if (!name) return "missing browser member executable";
        // An unmodified Chrome install starts its own updater from outside
        // the browser bundle. Include its work when attributed to Chrome.
        int updater = !strcmp(app, "Google Chrome") && !strcmp(name+1, "GoogleUpdater") &&
            strstr(path, "/GoogleUpdater.app/Contents/MacOS/GoogleUpdater");
        if (strstr(path, ".app/Contents/MacOS/") && !strstr(path, bundle) && !updater) {
            *identityError = 1;
            return "another app shares the browser coalition";
        }
        if (pid == root) {
            if (usage.ri_proc_start_abstime != start || strcmp(name+1, app) || found) {
                *identityError = 1;
                return "browser identity changed";
            }
            found = 1;
        } else if (renderer(name+1, app)) {
            out->renderers++;
        }
        out->count++;
        out->bytes += usage.ri_phys_footprint;
    }
    if (!found) return "browser missing from user coalition";
    if (!out->renderers) return "no browser renderer in coalition";
    if (out->count == out->renderers + 1) return "no browser helpers in coalition";
    // A stable task count also catches unreadable members and other UIDs.
    Usage *after = &out->usage;
    if (readUsage(id, after, sizeof(*after)) || before.started != after->started ||
        before.exited != after->exited || after->ticks < before.ticks)
        return "coalition changed while sampling";
    if (after->started < after->exited || after->started - after->exited != out->count)
        return "incomplete coalition footprint or unexpected process owner";
    return NULL;
}

static void report(const Sample *out, double ms) {
    printf("{\"pressure\":1,\"count\":%u,\"renderers\":%u,\"helpers\":%u,"
           "\"bytes\":%" PRIu64 ",\"cpuMs\":%.6f,", out->count, out->renderers,
           out->count - out->renderers - 1, out->bytes, out->usage.ticks * ms);
    printf("\"source\":\"coalition\",\"tasksStarted\":%" PRIu64 ",\"tasksExited\":%" PRIu64,
           out->usage.started, out->usage.exited);
    puts("}");
}

static int fail(const char *reason) {
    fprintf(stderr, "desktop-meter: %s\n", reason);
    return 1;
}

int main(int argc, char **argv) {
    if (!hosted()) return fail("requires the hosted macOS 15 arm64 desktop benchmark job");
    const char *usage = "usage: desktop-meter PID Browsy|Chrome|Safari";
    if (argc != 3) return fail(usage);
    char *end;
    long input = strtol(argv[1], &end, 10);
    if (*end || input < 2 || input > INT32_MAX) return fail(usage);
    const char *app = argv[2];
    if (!strcmp(app, "Chrome")) app = "Google Chrome";
    else if (strcmp(app, "Browsy") && strcmp(app, "Safari")) return fail(usage);

    pid_t root = (pid_t)input;
    struct proc_bsdshortinfo owner = {0};
    char path[PROC_PIDPATHINFO_MAXSIZE] = {0}, suffix[80];
    snprintf(suffix, sizeof(suffix), "/%s.app/Contents/MacOS/%s", app, app);
    // A short read can be interrupted. Retry only a failed syscall, never
    // an observed mismatch. Do not include paths, member IDs or UIDs in logs.
    for (int attempt = 0; ; ++attempt) {
        errno = 0;
        int size = proc_pidinfo(root, PROC_PIDT_SHORTBSDINFO, 0, &owner, sizeof(owner));
        if (size == (int)sizeof(owner)) break;
        if (size > 0 || attempt == 3 || (errno != EINTR && errno != EAGAIN)) {
            fprintf(stderr, "desktop-meter: browser owner read failed code %d length %d\n", errno, size);
            return 1;
        }
        usleep(2000);
    }
    if (owner.pbsi_pid != (uint32_t)root) return fail("browser PID mismatch");
    if (owner.pbsi_uid != getuid()) return fail("browser effective owner mismatch");
    if (owner.pbsi_ruid != getuid()) return fail("browser real owner mismatch");
    // XNU can report ESRCH during path reconstruction even when the task
    // still exists. Pin its start time before the first lookup and verify it
    // on retries and when measuring the browser. Never retry an owner or
    // path mismatch, a permission failure, or a different process.
    struct rusage_info_v2 initial;
    if (!counters(root, &initial)) return fail("browser start time unavailable");
    for (int attempt = 0; ; ++attempt) {
        errno = 0;
        if (proc_pidpath(root, path, sizeof(path)) > 0) break;
        int error = errno;
        if (attempt == 3 || (error != EINTR && error != EAGAIN && error != ESRCH && error != ENOENT)) {
            fprintf(stderr, "desktop-meter: browser path read failed code %d\n", error);
            return 1;
        }
        usleep(2000);
        struct rusage_info_v2 retry;
        if (!counters(root, &retry) || retry.ri_proc_start_abstime != initial.ri_proc_start_abstime)
            return fail("browser changed during path lookup");
    }
    if (strlen(path) < strlen(suffix) || strcmp(path + strlen(path) - strlen(suffix), suffix))
        return fail("browser executable suffix mismatch");
    uint64_t id = resourceID(root), self = resourceID(getpid());
    if (!id || !self || id == self)
        return fail("expected an isolated browser resource coalition");
    mach_timebase_info_data_t timebase;
    if (mach_timebase_info(&timebase) != KERN_SUCCESS || !timebase.numer || !timebase.denom)
        return fail("cannot convert Mach CPU time");
    ReadUsage readUsage = (ReadUsage)dlsym(RTLD_DEFAULT, "coalition_info_resource_usage");
    Usage probe = {0};
    if (!readUsage || readUsage(id, &probe, sizeof(probe))) return fail("no coalition counters");

    const char *problem = NULL;
    for (int attempt = 0; attempt < 4; ++attempt) {
        Sample sample = {0};
        int identityError = 0;
        problem = measure(&sample, root, initial.ri_proc_start_abstime, app, id, readUsage, &identityError);
        // A transient process-list race can clear. A confirmed mismatch invalidates the trial.
        if (identityError) return fail(problem);
        if (problem) {
            usleep(2000);
            continue;
        }
        int pressure = 0;
        size_t size = sizeof(pressure);
        if (sysctlbyname("kern.memorystatus_vm_pressure_level", &pressure, &size, NULL, 0) ||
            size != sizeof(pressure) || pressure != 1)
            return fail("memory pressure unknown or elevated");
        report(&sample, (double)timebase.numer / timebase.denom / 1000000.0);
        return 0;
    }
    return fail(problem);
}
