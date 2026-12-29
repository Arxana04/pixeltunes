// Runner-only substitute for the HTTP round trip, after forming the real POST.
static NSDictionary *fixture(NSURLRequest *request) {
    NSString *body = [[NSString alloc] initWithData:request.HTTPBody encoding:NSUTF8StringEncoding];
    NSString *prefix = @"grant_type=refresh_token&client_id=aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa&refresh_token=fixture%2B";
    if (![request.HTTPMethod isEqual:@"POST"] || ![request.URL.absoluteString isEqual:@"https://accounts.spotify.com/api/token"])
        return @{@"error":@"wrong_endpoint"};
    if (![body hasPrefix:prefix]) return @{@"error":@"unexpected_request_form"};
    NSInteger n = [[body substringFromIndex:prefix.length] integerValue];
    return @{@"access_token":[NSString stringWithFormat:@"access-%ld",(long)n],
      @"refresh_token":[NSString stringWithFormat:@"fixture+%ld",(long)n+1], @"expires_in":@3600};
}
