#!/usr/bin/env python3
"""App Store signing for CI without a registered device.

Xcode's automatic signing makes a development profile while archiving, and Apple refuses one when
the team has no device. App Store profiles need no device, so this script makes the signing
material itself through the App Store Connect API:

  setup    a fresh Apple Distribution certificate (its private key never leaves the runner) and an
           App Store profile for each bundle id, written to OUT_DIR
  cleanup  revokes that certificate and deletes the profiles again

A new certificate each run keeps the key out of the repository and its secrets, and revoking it
afterwards keeps the team under Apple's limit on distribution certificates. Builds already uploaded
are re-signed by Apple, so revoking does not affect them.

Needs ASC_KEY_ID, ASC_ISSUER_ID and ASC_KEY_P8 in the environment, and `pip install pyjwt
cryptography`. The bundle ids must already exist with their capabilities (docs/BETA.md): the API
cannot assign an App Group to an App ID.
"""
import base64
import json
import os
import sys
import time
import urllib.error
import urllib.parse
import urllib.request

import jwt
from cryptography import x509
from cryptography.hazmat.primitives import hashes, serialization
from cryptography.hazmat.primitives.asymmetric import rsa
from cryptography.x509.oid import NameOID

API = "https://api.appstoreconnect.apple.com/v1"


def token():
    now = int(time.time())
    return jwt.encode(
        {"iss": os.environ["ASC_ISSUER_ID"], "iat": now, "exp": now + 15 * 60, "aud": "appstoreconnect-v1"},
        os.environ["ASC_KEY_P8"],
        algorithm="ES256",
        headers={"kid": os.environ["ASC_KEY_ID"], "typ": "JWT"},
    )


def call(method, path, body=None, query=None):
    url = API + path + ("?" + urllib.parse.urlencode(query) if query else "")
    data = json.dumps(body).encode() if body is not None else None
    request = urllib.request.Request(url, data=data, method=method, headers={
        "Authorization": "Bearer " + token(),
        "Content-Type": "application/json",
    })
    try:
        with urllib.request.urlopen(request) as response:
            text = response.read()
            return json.loads(text) if text else None
    except urllib.error.HTTPError as error:
        detail = error.read().decode(errors="replace")
        sys.exit(f"App Store Connect refused {method} {path}: HTTP {error.code}\n{detail}")


def bundle_id(identifier):
    found = call("GET", "/bundleIds", query={"filter[identifier]": identifier, "limit": "200"})["data"]
    exact = [b for b in found if b["attributes"]["identifier"] == identifier]
    if not exact:
        sys.exit(f"The App ID {identifier} is not registered: add it in Certificates, Identifiers & Profiles (docs/BETA.md).")
    return exact[0]["id"]


def profile_name(identifier):
    return f"Tokizora CI {identifier}"


def delete_profiles(identifier):
    for profile in call("GET", "/profiles", query={"filter[name]": profile_name(identifier), "limit": "200"})["data"]:
        if profile["attributes"]["name"] == profile_name(identifier):
            call("DELETE", f"/profiles/{profile['id']}")


def setup(out, identifiers):
    os.makedirs(out, exist_ok=True)
    key = rsa.generate_private_key(public_exponent=65537, key_size=2048)
    csr = (x509.CertificateSigningRequestBuilder()
           .subject_name(x509.Name([x509.NameAttribute(NameOID.COMMON_NAME, "Tokizora CI")]))
           .sign(key, hashes.SHA256()))
    created = call("POST", "/certificates", {"data": {"type": "certificates", "attributes": {
        "certificateType": "DISTRIBUTION",
        "csrContent": csr.public_bytes(serialization.Encoding.PEM).decode(),
    }}})["data"]
    with open(os.path.join(out, "certificate-id"), "w") as f:
        f.write(created["id"])
    with open(os.path.join(out, "distribution.cer"), "wb") as f:
        f.write(base64.b64decode(created["attributes"]["certificateContent"]))
    with open(os.path.join(out, "distribution.key"), "wb") as f:
        f.write(key.private_bytes(serialization.Encoding.PEM, serialization.PrivateFormat.PKCS8,
                                  serialization.NoEncryption()))

    names = {}
    for identifier in identifiers:
        delete_profiles(identifier)
        profile = call("POST", "/profiles", {"data": {
            "type": "profiles",
            "attributes": {"name": profile_name(identifier), "profileType": "IOS_APP_STORE"},
            "relationships": {
                "bundleId": {"data": {"type": "bundleIds", "id": bundle_id(identifier)}},
                "certificates": {"data": [{"type": "certificates", "id": created["id"]}]},
            },
        }})["data"]["attributes"]
        with open(os.path.join(out, profile["uuid"] + ".mobileprovision"), "wb") as f:
            f.write(base64.b64decode(profile["profileContent"]))
        names[identifier] = profile_name(identifier)
    with open(os.path.join(out, "profiles.json"), "w") as f:
        json.dump(names, f, indent=2)
    print(f"Certificate {created['id']} and {len(names)} App Store profiles are in {out}")


def cleanup(out, identifiers):
    for identifier in identifiers:
        delete_profiles(identifier)
    path = os.path.join(out, "certificate-id")
    if os.path.exists(path):
        with open(path) as f:
            call("DELETE", f"/certificates/{f.read().strip()}")
        print("Revoked the CI certificate")


if __name__ == "__main__":
    if len(sys.argv) < 4 or sys.argv[1] not in ("setup", "cleanup"):
        sys.exit("usage: ios_signing.py setup|cleanup OUT_DIR BUNDLE_ID...")
    (setup if sys.argv[1] == "setup" else cleanup)(sys.argv[2], sys.argv[3:])
