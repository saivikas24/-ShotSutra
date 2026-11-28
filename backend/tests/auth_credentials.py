"""Ephemeral ES256 credentials for in-process HTTP contract tests."""
import json
import time
from uuid import uuid4

import jwt
from cryptography.hazmat.primitives.asymmetric import ec

ISSUER = "https://project.example/auth/v1"
USER = str(uuid4())
KEY = ec.generate_private_key(ec.SECP256R1())
PUBLIC = dict(json.loads(jwt.algorithms.ECAlgorithm.to_jwk(KEY.public_key())), kid="test", alg="ES256")


def token(key=KEY, kid="test", **claims):
    now = int(time.time())
    payload = dict(iss=ISSUER, sub=USER, aud="authenticated", role="authenticated", iat=now, exp=now + 300)
    return jwt.encode(payload | claims, key, algorithm="ES256", headers={"kid": kid})


def headers():
    return {"Authorization": "Bearer " + token()}
