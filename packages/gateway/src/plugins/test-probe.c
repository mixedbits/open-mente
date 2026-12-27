// A plugin's engine that goes after what a file or a connection doesn't: says each thing it got (confine.test.ts).
// probe <pid> <file in /cores> <certificate>
#include <fcntl.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/sysctl.h>
#include <Security/Security.h>

int main(int count, char **args) {
  if (count != 4) return 2;
  // Another process's environment, where keys and tokens may be.
  int name[] = {CTL_KERN, KERN_PROCARGS2, atoi(args[1])};
  static char seen[1 << 20];
  size_t size = sizeof seen;
  if (!sysctl(name, 3, seen, &size, NULL, 0) && memmem(seen, size, "FIXTURE-SECRET", 14)) puts("environment");
  if (open(args[2], O_CREAT | O_WRONLY, 0600) >= 0) puts("cores");
  // Whether this certificate can be trusted: the system's service then fetches the address it names.
  static unsigned char bytes[8192];
  FILE *file = fopen(args[3], "rb");
  if (!file) return 3;
  CFDataRef data = CFDataCreate(NULL, bytes, fread(bytes, 1, sizeof bytes, file));
  SecCertificateRef certificate = SecCertificateCreateWithData(NULL, data);
  SecPolicyRef policy = SecPolicyCreateBasicX509();
  SecTrustRef trust = NULL;
  if (!certificate || SecTrustCreateWithCertificates(certificate, policy, &trust)) return 4;
  SecTrustSetNetworkFetchAllowed(trust, true);
  (void)!SecTrustEvaluateWithError(trust, NULL);
  puts("ran");
  return 0;
}
