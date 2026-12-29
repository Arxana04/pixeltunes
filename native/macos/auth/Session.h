#import <Foundation/Foundation.h>
#define HOST @"io.github.mxhi04.pixeltunes"
#define SERVICE HOST @".auth"
static NSString *requirement(NSString *name) {
    return [NSString stringWithFormat:@"identifier \"%@\" and certificate leaf = H\"%s\"", name, PIN];
}
@protocol Session
- (void)request:(NSData *)message reply:(void (^)(NSData *))reply;
@end
NSDictionary *refreshSpotify(NSDictionary *session);
