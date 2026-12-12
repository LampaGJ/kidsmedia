#import <Foundation/Foundation.h>
#import <objc/runtime.h>
#import <objc/message.h>
#import <dlfcn.h>
static id S(id o, const char *s) { return ((id (*)(id, SEL))objc_msgSend)(o, sel_registerName(s)); }
int main(int argc, char **argv) {
  @autoreleasepool {
    if (!dlopen("/System/Library/PrivateFrameworks/WorkflowKit.framework/Versions/A/WorkflowKit", RTLD_NOW)) return 1;
    NSString *name = [NSString stringWithUTF8String:argv[2]]; const char *op = argv[3]; NSString *arg = argc > 4 ? [NSString stringWithUTF8String:argv[4]] : @"";
    NSError *err = nil;
    id db = ((id (*)(id, SEL))objc_msgSend)(objc_getClass("WFDatabase"), sel_registerName("alloc"));
    db = ((id (*)(id, SEL, long, id, NSError **))objc_msgSend)(db, sel_registerName("initWithPersistenceMode:fileURL:error:"), 0L, [NSURL fileURLWithPath:[NSString stringWithUTF8String:argv[1]]], &err);
    id proxy = ((id (*)(id, SEL))objc_msgSend)(objc_getClass("WFDatabaseProxy"), sel_registerName("alloc"));
    proxy = ((id (*)(id, SEL, id))objc_msgSend)(proxy, sel_registerName("initWithDatabase:"), db);
    id ref = ((id (*)(id, SEL, id))objc_msgSend)(proxy, sel_registerName("uniqueVisibleReferenceForWorkflowName:"), name);
    if (!ref) { printf("no unique reference\n"); return 3; }
    NSError *e = nil;
    id rec = ((id (*)(id, SEL, id, NSError **))objc_msgSend)(db, sel_registerName("recordWithDescriptor:error:"), ref, &e);
    if (strcmp(op, "addtype") == 0 || strcmp(op, "rmtype") == 0) {
      NSMutableArray *t = [NSMutableArray arrayWithArray:[rec valueForKey:@"workflowTypes"]];
      if (strcmp(op, "addtype") == 0) { if (![t containsObject:arg]) [t addObject:arg]; } else [t removeObject:arg];
      ((void (*)(id, SEL, id))objc_msgSend)(rec, sel_registerName("setWorkflowTypes:"), t);
    } else if (strcmp(op, "lock") == 0) {
      ((void (*)(id, SEL, BOOL))objc_msgSend)(rec, sel_registerName("setDisabledOnLockScreen:"), [arg boolValue]);
    } else if (strcmp(op, "search") == 0) {
      ((void (*)(id, SEL, BOOL))objc_msgSend)(rec, sel_registerName("setShowInSearch:"), [arg boolValue]);
    } else if (strcmp(op, "surfaces") == 0) {
      ((void (*)(id, SEL, id))objc_msgSend)(rec, sel_registerName("setQuickActionSurfacesForSharing:"), @[arg]);
    }
    BOOL ok = ((BOOL (*)(id, SEL, id, id, NSError **))objc_msgSend)(db, sel_registerName("saveRecord:withDescriptor:error:"), rec, ref, &e);
    id ref2 = ((id (*)(id, SEL, id))objc_msgSend)(proxy, sel_registerName("uniqueVisibleReferenceForWorkflowName:"), name);
    id rec2 = ((id (*)(id, SEL, id, NSError **))objc_msgSend)(db, sel_registerName("recordWithDescriptor:error:"), ref2, &e);
    id cols = ((id (*)(id, SEL, id))objc_msgSend)(db, sel_registerName("collectionsForWorkflowReference:"), ref2);
    NSMutableArray *cn = [NSMutableArray array];
    for (id c in (NSArray *)([cols respondsToSelector:@selector(allObjects)] ? [cols allObjects] : cols)) [cn addObject:[[c valueForKey:@"identifier"] description]];
    [cn sortUsingSelector:@selector(compare:)];
    printf("save=%d types=%s lockDisabled=%d showInSearch=%d ref.receivesInputFromSearch=%d surfaces=%s collections=%s\n", (int)ok,
      [[[(NSArray *)[rec2 valueForKey:@"workflowTypes"] sortedArrayUsingSelector:@selector(compare:)] componentsJoinedByString:@","] UTF8String],
      (int)[[rec2 valueForKey:@"disabledOnLockScreen"] boolValue], (int)[[rec2 valueForKey:@"showInSearch"] boolValue],
      (int)[[ref2 valueForKey:@"receivesInputFromSearch"] boolValue], [[[rec2 valueForKey:@"quickActionSurfacesForSharing"] description] UTF8String], [[cn componentsJoinedByString:@","] UTF8String]);
  }
  return 0;
}
