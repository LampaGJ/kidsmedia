// shortcuts-attrs: read or change the seven Shortcut attributes of ONE named shortcut,
// through WorkflowKit in this process (no helper Shortcut, no window scripting).
//
//   shortcuts-attrs get <db> <name>
//   shortcuts-attrs set <db> <name> <attribute> <on|off> [--notify]
//
// <db> is a Shortcuts.sqlite file. tools/shortcuts-attrs.sh passes a scratch backup
// for `get` and for a dry-run `set`. Evidence and unknowns:
// claudedocs/research/2026-12-12-shortcuts-attrs-direct/README.md
//
// Output: one JSON object on stdout. Exit codes: 0 ok, 2 database did not open,
// 3 no unique visible shortcut of that name, 4 no record, 5 attribute not settable,
// 6 save failed, 64 usage.
//
// The attribute keys are the app's own ShortcutAttribute ids. Six of the seven map to a
// workflow type or a stored flag (measured by diffing the stored row, see the README).
// receivesInputFromSearch can be read but not set: no type string changed it.

#import <Foundation/Foundation.h>
#import <objc/runtime.h>
#import <objc/message.h>
#import <dlfcn.h>

static const char *WORKFLOWKIT = "/System/Library/PrivateFrameworks/WorkflowKit.framework/Versions/A/WorkflowKit";

// attribute id -> workflow type string (the record's workflowTypes vocabulary)
static NSDictionary<NSString *, NSString *> *typeAttributes(void) {
  return @{
    @"showInShareSheet": @"ActionExtension",
    @"quickActions": @"QuickActions",
    @"pinInMenuBar": @"MenuBar",
    @"showOnWatch": @"Watch",
    @"onScreenContent": @"ReceivesOnScreenContent",
  };
}

static id send0(id o, const char *sel) { return ((id (*)(id, SEL))objc_msgSend)(o, sel_registerName(sel)); }

static NSDictionary *readAttributes(id record, id reference) {
  NSArray *types = [record valueForKey:@"workflowTypes"] ?: @[];
  NSMutableDictionary *out = [NSMutableDictionary dictionary];
  NSDictionary *map = typeAttributes();
  for (NSString *key in map) out[key] = [NSNumber numberWithBool:[types containsObject:map[key]]];
  out[@"allowWhenLocked"] = [NSNumber numberWithBool:![[record valueForKey:@"disabledOnLockScreen"] boolValue]];
  out[@"receivesInputFromSearch"] = [NSNumber numberWithBool:[[reference valueForKey:@"receivesInputFromSearch"] boolValue]];
  return out;
}

static void emit(NSString *name, NSDictionary *attrs, NSString *note) {
  NSMutableDictionary *o = [NSMutableDictionary dictionaryWithDictionary:@{@"name": name, @"attributes": attrs}];
  if (note) o[@"note"] = note;
  NSData *d = [NSJSONSerialization dataWithJSONObject:o options:NSJSONWritingSortedKeys error:nil];
  printf("%s\n", [[[NSString alloc] initWithData:d encoding:NSUTF8StringEncoding] UTF8String]);
}

int main(int argc, char **argv) {
  @autoreleasepool {
    if (argc < 4) { fprintf(stderr, "usage: shortcuts-attrs get <db> <name> | set <db> <name> <attribute> <on|off> [--notify]\n"); return 64; }
    NSString *mode = [NSString stringWithUTF8String:argv[1]];
    NSString *dbPath = [NSString stringWithUTF8String:argv[2]];
    NSString *name = [NSString stringWithUTF8String:argv[3]];
    BOOL isSet = [mode isEqualToString:@"set"];
    if (!isSet && ![mode isEqualToString:@"get"]) { fprintf(stderr, "unknown mode %s\n", argv[1]); return 64; }
    if (isSet && argc < 6) { fprintf(stderr, "set needs <attribute> <on|off>\n"); return 64; }
    BOOL notify = NO;
    for (int i = 4; i < argc; i++) if (strcmp(argv[i], "--notify") == 0) notify = YES;

    if (!dlopen(WORKFLOWKIT, RTLD_NOW)) { fprintf(stderr, "cannot load WorkflowKit: %s\n", dlerror()); return 2; }

    NSError *err = nil;
    id db = send0(objc_getClass("WFDatabase"), "alloc");
    db = ((id (*)(id, SEL, long, id, NSError **))objc_msgSend)(db, sel_registerName("initWithPersistenceMode:fileURL:error:"), 0L, [NSURL fileURLWithPath:dbPath], &err);
    if (!db) { fprintf(stderr, "database did not open: %s\n", err ? [[err localizedDescription] UTF8String] : "unknown"); return 2; }
    id proxy = send0(objc_getClass("WFDatabaseProxy"), "alloc");
    proxy = ((id (*)(id, SEL, id))objc_msgSend)(proxy, sel_registerName("initWithDatabase:"), db);

    id reference = ((id (*)(id, SEL, id))objc_msgSend)(proxy, sel_registerName("uniqueVisibleReferenceForWorkflowName:"), name);
    if (!reference) { fprintf(stderr, "no unique visible shortcut named \"%s\"\n", argv[3]); return 3; }
    id record = ((id (*)(id, SEL, id, NSError **))objc_msgSend)(db, sel_registerName("recordWithDescriptor:error:"), reference, &err);
    if (!record) { fprintf(stderr, "no record for that shortcut\n"); return 4; }

    if (!isSet) { emit(name, readAttributes(record, reference), nil); return 0; }

    NSString *attr = [NSString stringWithUTF8String:argv[4]];
    NSString *value = [NSString stringWithUTF8String:argv[5]];
    BOOL on = [value isEqualToString:@"on"];
    if (!on && ![value isEqualToString:@"off"]) { fprintf(stderr, "value must be on or off\n"); return 64; }

    NSString *type = typeAttributes()[attr];
    if (type) {
      NSMutableArray *types = [NSMutableArray arrayWithArray:[record valueForKey:@"workflowTypes"] ?: @[]];
      if (on) { if (![types containsObject:type]) [types addObject:type]; } else [types removeObject:type];
      ((void (*)(id, SEL, id))objc_msgSend)(record, sel_registerName("setWorkflowTypes:"), types);
    } else if ([attr isEqualToString:@"allowWhenLocked"]) {
      ((void (*)(id, SEL, BOOL))objc_msgSend)(record, sel_registerName("setDisabledOnLockScreen:"), !on);
    } else {
      fprintf(stderr, "attribute \"%s\" is not settable here (receivesInputFromSearch has no known setter)\n", argv[4]);
      return 5;
    }

    if (notify) ((void (*)(id, SEL, BOOL))objc_msgSend)(db, sel_registerName("setPostDistributedNotifications:"), YES);
    BOOL saved = ((BOOL (*)(id, SEL, id, id, NSError **))objc_msgSend)(db, sel_registerName("saveRecord:withDescriptor:error:"), record, reference, &err);
    if (!saved) { fprintf(stderr, "save failed: %s\n", err ? [[err localizedDescription] UTF8String] : "unknown"); return 6; }

    id reference2 = ((id (*)(id, SEL, id))objc_msgSend)(proxy, sel_registerName("uniqueVisibleReferenceForWorkflowName:"), name);
    id record2 = ((id (*)(id, SEL, id, NSError **))objc_msgSend)(db, sel_registerName("recordWithDescriptor:error:"), reference2 ?: reference, &err);
    emit(name, readAttributes(record2 ?: record, reference2 ?: reference), notify ? @"saved with distributed notifications on" : @"saved");
  }
  return 0;
}
