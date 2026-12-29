// CI-only protocol. No credentials or arbitrary URLs cross this interface.
#import <Foundation/Foundation.h>
#import <Security/Security.h>
#import <unistd.h>
#define HOST @"io.github.mxhi04.pixeltunes.probe"
#define SERVICE HOST @".auth"
static NSString *requirement(NSString *name) {
    return [NSString stringWithFormat:@"identifier \"%@\" and certificate leaf = H\"%s\"", name, PIN];
}
@protocol Session
- (void)perform:(NSString *)action reply:(void (^)(NSString *, int))reply;
@end

#ifdef HELPER
@interface Broker : NSObject <Session, NSXPCListenerDelegate>
@end
@implementation Broker
- (BOOL)listener:(NSXPCListener *)listener shouldAcceptNewConnection:(NSXPCConnection *)peer {
    [peer setCodeSigningRequirement:requirement(HOST)];
    peer.exportedInterface = [NSXPCInterface interfaceWithProtocol:@protocol(Session)];
    peer.exportedObject = self;
    [peer resume];
    return YES;
}
- (NSString *)run:(NSString *)action {
    NSDictionary *item = @{(__bridge id)kSecClass:(__bridge id)kSecClassGenericPassword,
      (__bridge id)kSecAttrService:SERVICE, (__bridge id)kSecAttrAccount:@"synthetic-user"};
    NSMutableDictionary *query = item.mutableCopy;
    OSStatus status;
    if ([action isEqual:@"connect"]) {
        query[(__bridge id)kSecValueData] = [@"fixture-0" dataUsingEncoding:NSUTF8StringEncoding];
        status = SecItemAdd((__bridge CFDictionaryRef)query, NULL);
    } else if ([action isEqual:@"logout"]) {
        status = SecItemDelete((__bridge CFDictionaryRef)item);
    } else {
        query[(__bridge id)kSecReturnData] = @YES;
        CFTypeRef result = NULL;
        status = SecItemCopyMatching((__bridge CFDictionaryRef)query, &result);
        NSData *data = CFBridgingRelease(result);
        if (status == errSecItemNotFound) return @"signed-out";
        if (status == errSecSuccess) {
            // Simulate the Spotify token endpoint accepting only the current grant.
            NSString *token = [[NSString alloc] initWithData:data encoding:NSUTF8StringEncoding];
            NSInteger generation = [action.lastPathComponent integerValue];
            if (![token isEqual:[NSString stringWithFormat:@"fixture-%ld",(long)generation]]) return @"stale";
            if ([action hasPrefix:@"restore/"]) return @"connected";
            if (![action hasPrefix:@"refresh/"]) return @"invalid";
            NSString *next = [NSString stringWithFormat:@"fixture-%ld",(long)generation+1];
            NSDictionary *update = @{(__bridge id)kSecValueData:[next dataUsingEncoding:NSUTF8StringEncoding]};
            status = SecItemUpdate((__bridge CFDictionaryRef)item, (__bridge CFDictionaryRef)update);
        }
    }
    return status == errSecSuccess ? @"ok" : [NSString stringWithFormat:@"Keychain error %d",status];
}
- (void)perform:(NSString *)action reply:(void (^)(NSString *, int))reply {
    @synchronized(self) { reply([self run:action], getpid()); }
    // Force a cold Keychain read on the next launch.
    dispatch_after(dispatch_time(DISPATCH_TIME_NOW, 300*NSEC_PER_MSEC), dispatch_get_main_queue(), ^{ exit(0); });
}
@end
int main(void) {
    @autoreleasepool {
        if (SecKeychainSetUserInteractionAllowed(false) != errSecSuccess) return 2;
        Broker *broker = [Broker new];
        NSXPCListener *listener = [NSXPCListener serviceListener];
        listener.delegate = broker;
        [listener resume];
        [broker self];
    }
    return 1;
}
#else
int main(int argc, const char *argv[]) {
    @autoreleasepool {
        if (argc != 3) return 2;
        NSXPCConnection *link = [[NSXPCConnection alloc] initWithServiceName:SERVICE];
        [link setCodeSigningRequirement:requirement(SERVICE)];
        link.remoteObjectInterface = [NSXPCInterface interfaceWithProtocol:@protocol(Session)];
        [link resume];
        id<Session> proxy = [link synchronousRemoteObjectProxyWithErrorHandler:^(NSError *err) {
            fprintf(stderr, "XPC error %ld\n",(long)err.code);
            exit(42);
        }];
        __block int outcome = 1;
        [proxy perform:@(argv[1]) reply:^(NSString *state, int pid) {
            printf("build=%s action=%s result=%s helper=%d\n", BUILD, argv[1], state.UTF8String, pid);
            outcome = [state isEqual:@(argv[2])] ? 0 : 1;
        }];
        [link invalidate];
        return outcome;
    }
}
#endif
