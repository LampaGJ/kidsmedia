// Prints the name of every distributed notification that mentions shortcuts or workflows,
// with the seconds since start, until the deadline. Used by live-probe.sh to see whether a
// live attribute write announces itself. Usage: probe-notify-observer <seconds>
#import <Foundation/Foundation.h>
int main(int argc, char **argv) {
  @autoreleasepool {
    double secs = argc > 1 ? atof(argv[1]) : 60;
    NSDate *t0 = [NSDate date];
    setvbuf(stdout, NULL, _IOLBF, 0);
    NSRegularExpression *re = [NSRegularExpression regularExpressionWithPattern:@"shortcut|workflow|voiceshortcut|linkd|siriactions" options:NSRegularExpressionCaseInsensitive error:nil];
    [[NSDistributedNotificationCenter defaultCenter] addObserverForName:nil object:nil queue:nil usingBlock:^(NSNotification *n) {
      NSString *name = n.name ?: @"";
      if ([re numberOfMatchesInString:name options:0 range:NSMakeRange(0, name.length)])
        printf("%.1fs %s\n", -[t0 timeIntervalSinceNow], [name UTF8String]);
    }];
    printf("observer started\n");
    [[NSRunLoop currentRunLoop] runUntilDate:[NSDate dateWithTimeIntervalSinceNow:secs]];
    printf("observer ended\n");
  }
  return 0;
}
