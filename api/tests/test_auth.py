from conftest import PASSWORD


def test_login_logout(make_user, client_for):
    user = make_user("a@example.com")
    client = client_for()
    assert client.get("/api/auth/me").status_code == 401
    r = client.post("/api/auth/login", json={"email": "A@Example.com ", "password": PASSWORD})
    assert r.status_code == 200 and r.json()["user"]["email"] == "a@example.com"
    assert client.get("/api/auth/me").json()["user"]["id"] == user.id
    client.post("/api/auth/logout")
    assert client.get("/api/auth/me").status_code == 401


def test_wrong_password_and_rate_limit(make_user, client_for):
    make_user("a@example.com")
    client = client_for()
    for _ in range(10):
        assert client.post("/api/auth/login", json={"email": "a@example.com", "password": "nope"}).status_code == 401
    r = client.post("/api/auth/login", json={"email": "a@example.com", "password": PASSWORD})
    assert r.status_code == 429


def test_cross_site_write_refused(make_user, client_for):
    client = client_for(make_user("a@example.com"))
    r = client.post("/api/auth/logout", headers={"Origin": "https://evil.example"})
    assert r.status_code == 403


def test_change_password(make_user, client_for):
    user = make_user("a@example.com")
    client = client_for(user)
    assert client.post("/api/auth/password", json={"current": PASSWORD, "new": "short"}).status_code == 400
    assert client.post("/api/auth/password", json={"current": "wrong", "new": "a much longer one"}).status_code == 401
    assert client.post("/api/auth/password", json={"current": PASSWORD, "new": "a much longer one"}).status_code == 200
    fresh = client_for()
    assert fresh.post("/api/auth/login", json={"email": user.email, "password": "a much longer one"}).status_code == 200


def test_passkey_options_need_login(make_user, client_for):
    assert client_for().post("/api/auth/passkeys/register/options").status_code == 401
    client = client_for(make_user("a@example.com"))
    r = client.post("/api/auth/passkeys/register/options")
    assert r.status_code == 200 and r.json()["rp"]["id"] == "localhost"
    assert client_for().post("/api/auth/passkeys/login/options").json()["rpId"] == "localhost"
