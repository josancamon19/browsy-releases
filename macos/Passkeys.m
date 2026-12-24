#import "Passkeys.h"
#import <Cocoa/Cocoa.h>
#import <Security/SecTask.h>

NSString *BrowsyPasskeyHelp(BOOL entitled,BrowsyPasskeyAuthorization (^readState)(void)) {
    NSString *status=@"This copy of Browsy can’t use passkeys from Apple Passwords directly on this Mac.";
    if (entitled) {
        switch (readState()) {
            case ASAuthorizationWebBrowserPublicKeyCredentialManagerAuthorizationStateAuthorized:
                status=@"macOS allows Browsy to use passkeys. Choose the passkey option on the website and follow the Mac prompt.";
                break;
            case ASAuthorizationWebBrowserPublicKeyCredentialManagerAuthorizationStateDenied:
                status=@"To allow passkeys, turn on Browsy in System Settings → Privacy & Security → Passkeys Access for Web Browsers.";
                break;
            case ASAuthorizationWebBrowserPublicKeyCredentialManagerAuthorizationStateNotDetermined:
                status=@"Choose the passkey option on the website. When macOS asks, allow Browsy to use passkeys.";
                break;
            default:
                status=@"Browsy couldn’t check passkey access on this Mac.";
                break;
        }
    }
    return [status stringByAppendingString:@"\n\nIf your iPhone has the passkey, turn on Bluetooth on both devices. "
            @"At sign-in, choose another device if offered, then scan the QR code with your iPhone."];
}

void BrowsyShowPasskeys(void) {
#ifndef BROWSY_BACKGROUND
    SecTaskRef task=SecTaskCreateFromSelf(NULL);
    CFTypeRef value=task ? SecTaskCopyValueForEntitlement(task,
        CFSTR("com.apple.developer.web-browser.public-key-credential"),NULL) : NULL;
    BOOL entitled=value==kCFBooleanTrue;
    if (value) CFRelease(value);
    if (task) CFRelease(task);

    NSAlert *alert=[NSAlert new];
    alert.messageText=@"Passkeys on this Mac";
    alert.informativeText=BrowsyPasskeyHelp(entitled,^BrowsyPasskeyAuthorization{
        ASAuthorizationWebBrowserPublicKeyCredentialManager *manager=[ASAuthorizationWebBrowserPublicKeyCredentialManager new];
        // A message to nil would return zero, which means authorized.
        return manager ? manager.authorizationStateForPlatformCredentials : (BrowsyPasskeyAuthorization)-1;
    });
    [alert runModal];
#endif
}
