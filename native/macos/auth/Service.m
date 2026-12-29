#import "Session.h"
#import <Security/Security.h>

static NSDictionary *failure(void) { return @{@"error":@"secure_storage_locked"}; }
static NSDictionary *item(void) {
    return @{(__bridge id)kSecClass:(__bridge id)kSecClassGenericPassword,
        (__bridge id)kSecAttrService:SERVICE, (__bridge id)kSecAttrAccount:@"Spotify PKCE"};
}
static BOOL valid(id token) {
    return [token isKindOfClass:NSString.class] && [token length] > 0;
}
static BOOL store(NSDictionary *session) {
    if (!valid(session[@"refreshToken"]) || !valid(session[@"clientId"])) return NO;
    NSData *bytes = [NSJSONSerialization dataWithJSONObject:session options:0 error:nil];
    NSDictionary *value = @{(__bridge id)kSecValueData:bytes};
    OSStatus status = SecItemUpdate((__bridge CFDictionaryRef)item(), (__bridge CFDictionaryRef)value);
    if (status != errSecItemNotFound) return status == errSecSuccess;
    NSMutableDictionary *entry = item().mutableCopy;
    [entry addEntriesFromDictionary:value];
    return SecItemAdd((__bridge CFDictionaryRef)entry,NULL) == errSecSuccess;
}
static NSDictionary *execute(NSDictionary *message) {
    NSString *op = message[@"op"];
    if ([op isEqual:@"logout"]) {
        OSStatus status = SecItemDelete((__bridge CFDictionaryRef)item());
        return status == errSecSuccess || status == errSecItemNotFound ? @{@"ok":@YES} : failure();
    }
    if ([op isEqual:@"save"]) {
        if (!valid(message[@"refreshToken"]) || !valid(message[@"clientId"])) return failure();
        return store(@{@"refreshToken":message[@"refreshToken"],@"clientId":message[@"clientId"]}) ? @{@"ok":@YES} : failure();
    }
    if (![op isEqual:@"has"] && ![op isEqual:@"refresh"]) return failure();
    NSMutableDictionary *query = item().mutableCopy;
    query[(__bridge id)kSecReturnData] = @YES;
    CFTypeRef raw = NULL;
    OSStatus status = SecItemCopyMatching((__bridge CFDictionaryRef)query,&raw);
    NSData *bytes = CFBridgingRelease(raw);
    if (status == errSecItemNotFound) return @{@"error":@"no_refresh_token"};
    if (status || !bytes) return failure();
    NSDictionary *session = [NSJSONSerialization JSONObjectWithData:bytes options:0 error:nil];
    if (![session isKindOfClass:NSDictionary.class] || !valid(session[@"refreshToken"]) || !valid(session[@"clientId"])) return failure();
    if ([op isEqual:@"has"]) return @{@"ok":@YES};
    NSDictionary *data = refreshSpotify(session);
    if (!valid(data[@"access_token"])) {
        NSString *error = valid(data[@"error"]) ? data[@"error"] : @"network_error";
        return @{@"error":error,@"delay":data[@"delay"] ?: @5000};
    }
    NSString *next = data[@"refresh_token"];
    if (valid(next) && ![next isEqual:session[@"refreshToken"]] &&
        !store(@{@"clientId":session[@"clientId"],@"refreshToken":next})) return failure();
    // Only return short-lived credentials to the signed host.
    return @{@"access_token":data[@"access_token"],@"expires_in":data[@"expires_in"] ?: @3600,
             @"scope":data[@"scope"] ?: @"", @"clientId":session[@"clientId"]};
}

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
- (void)request:(NSData *)message reply:(void (^)(NSData *))reply {
    @synchronized(self) {
        NSDictionary *body = [NSJSONSerialization JSONObjectWithData:message options:0 error:nil];
        NSDictionary *result = [body isKindOfClass:NSDictionary.class] ? execute(body) : failure();
        reply([NSJSONSerialization dataWithJSONObject:result options:0 error:nil]);
    }
}
@end
int main(void) {
    @autoreleasepool {
        if (SecKeychainSetUserInteractionAllowed(false) != errSecSuccess) return 2;
        __attribute__((objc_precise_lifetime)) Broker *broker = [Broker new];
        NSXPCListener *listener = [NSXPCListener serviceListener];
        listener.delegate = broker;
        [listener resume];
    }
    return 1;
}
