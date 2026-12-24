// Never read Apple Passwords or ask macOS for permission in a UI test.
#ifndef BROWSY_BACKGROUND
#error Requires the background UI fixture
#endif
#import "Passkeys.h"

NSString *BrowsyCheckPasskeys(void) {
    __block NSUInteger reads=0;
    __block BrowsyPasskeyAuthorization state=ASAuthorizationWebBrowserPublicKeyCredentialManagerAuthorizationStateAuthorized;
    BrowsyPasskeyAuthorization (^readState)(void)=^{
        reads++;
        return state;
    };
    NSString *message=BrowsyPasskeyHelp(NO,readState);
    if (reads || ![message containsString:@"Apple Passwords"] || [message containsString:@"System Settings"])
        return @"An unprovisioned copy must explain the limit without checking or suggesting Mac permissions";
    for (NSString *step in @[@"iPhone",@"Bluetooth",@"another device",@"QR code"]) {
        if (![message containsString:step]) return @"Missing nearby iPhone instructions";
    }
    message=BrowsyPasskeyHelp(YES,readState);
    if (![message containsString:@"allows Browsy"] || [message containsString:@"System Settings"])
        return @"An authorized copy should direct the user to the website";
    state=ASAuthorizationWebBrowserPublicKeyCredentialManagerAuthorizationStateDenied;
    message=BrowsyPasskeyHelp(YES,readState);
    if (![message containsString:@"Privacy & Security"] || ![message containsString:@"Passkeys Access for Web Browsers"])
        return @"Missing instructions to restore passkey access";
    state=ASAuthorizationWebBrowserPublicKeyCredentialManagerAuthorizationStateNotDetermined;
    message=BrowsyPasskeyHelp(YES,readState);
    if (![message containsString:@"website"] || ![message containsString:@"asks"] || [message containsString:@"System Settings"])
        return @"First use must start at the website";
    state=(BrowsyPasskeyAuthorization)99;
    if (![BrowsyPasskeyHelp(YES,readState) containsString:@"couldn’t check"] || reads!=4)
        return @"An unknown state must not imply access or reuse a stale decision";
    return nil;
}
