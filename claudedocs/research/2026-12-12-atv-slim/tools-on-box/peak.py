import resource, subprocess, sys, time
t = time.monotonic()
rc = subprocess.call(sys.argv[1:])
r = resource.getrusage(resource.RUSAGE_CHILDREN)
print("PEAK rc=%d wall=%.1fs maxrss=%.1fMB" % (rc, time.monotonic() - t, r.ru_maxrss / 1024.0))
sys.exit(rc)
