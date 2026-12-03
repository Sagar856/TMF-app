package com.trackmoneyflow.app;

import android.os.CancellationSignal;
import androidx.core.content.ContextCompat;
import androidx.credentials.ClearCredentialStateRequest;
import androidx.credentials.Credential;
import androidx.credentials.CredentialManager;
import androidx.credentials.CredentialManagerCallback;
import androidx.credentials.CustomCredential;
import androidx.credentials.GetCredentialRequest;
import androidx.credentials.GetCredentialResponse;
import androidx.credentials.exceptions.ClearCredentialException;
import androidx.credentials.exceptions.GetCredentialCancellationException;
import androidx.credentials.exceptions.GetCredentialException;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.google.android.libraries.identity.googleid.GetSignInWithGoogleOption;
import com.google.android.libraries.identity.googleid.GoogleIdTokenCredential;
import com.google.android.libraries.identity.googleid.GoogleIdTokenParsingException;

@CapacitorPlugin(name = "MinarthGoogle")
public class MinarthGooglePlugin extends Plugin {
    private CancellationSignal pending;

    // The Kotlin API can throw this checked exception without declaring it to javac.
    private static String readIdToken(Credential credential) throws GoogleIdTokenParsingException {
        return GoogleIdTokenCredential.createFrom(credential.getData()).getIdToken();
    }

    @PluginMethod
    public void chooseAccount(PluginCall call) {
        String clientId = call.getString("clientId", "");
        String nonce = call.getString("nonce", "");
        if (!clientId.matches("[\\w-]+\\.apps\\.googleusercontent\\.com") || !nonce.matches("[0-9a-f]{64}")) {
            call.reject("Google sign-in is not configured.");
            return;
        }
        getActivity().runOnUiThread(() -> {
            if (pending != null) {
                call.reject("Google sign-in is already in progress.");
                return;
            }
            try {
                GetCredentialRequest request = new GetCredentialRequest.Builder()
                    .addCredentialOption(new GetSignInWithGoogleOption.Builder(clientId).setNonce(nonce).build()).build();
                pending = new CancellationSignal();
                CredentialManager.create(getContext()).getCredentialAsync(getActivity(), request, pending,
                    ContextCompat.getMainExecutor(getContext()), new CredentialManagerCallback<GetCredentialResponse, GetCredentialException>() {
                        @Override public void onResult(GetCredentialResponse response) {
                            pending = null;
                            Credential credential = response.getCredential();
                            if (!(credential instanceof CustomCredential) ||
                                !GoogleIdTokenCredential.TYPE_GOOGLE_ID_TOKEN_CREDENTIAL.equals(credential.getType())) {
                                call.reject("Google did not return an ID token.");
                                return;
                            }
                            try {
                                JSObject result = new JSObject();
                                result.put("idToken", readIdToken(credential));
                                call.resolve(result);
                            } catch (GoogleIdTokenParsingException e) {
                                call.reject("Could not read the Google credential.");
                            }
                        }
                        @Override public void onError(GetCredentialException error) {
                            pending = null;
                            call.reject("Google account selection did not finish.",
                                error instanceof GetCredentialCancellationException ? "CANCELLED" : "UNAVAILABLE");
                        }
                    });
            } catch (IllegalStateException | IllegalArgumentException error) {
                pending = null;
                call.reject("Google sign-in is unavailable.");
            }
        });
    }

    @PluginMethod
    public void clearCredentialState(PluginCall call) {
        CredentialManager.create(getContext()).clearCredentialStateAsync(new ClearCredentialStateRequest(), null,
            ContextCompat.getMainExecutor(getContext()), new CredentialManagerCallback<Void, ClearCredentialException>() {
                @Override public void onResult(Void unused) { call.resolve(); }
                @Override public void onError(ClearCredentialException error) { call.reject("Could not reset the account chooser."); }
            });
    }

    @Override protected void handleOnDestroy() {
        if (pending != null) pending.cancel();
    }
}
