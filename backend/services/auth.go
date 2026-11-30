package services

import (
	"context"
	"errors"
	"time"

	"github.com/golang-jwt/jwt/v5"
	"golang.org/x/crypto/bcrypt"

	"zentmonitor/models"
)

var ErrInvalidCredentials = errors.New("username atau password salah")

const tokenTTL = 24 * time.Hour

// Claims is what a bearer token carries; the middleware injects it into the
// request context so handlers can scope by role and corporate.
type Claims struct {
	UserID      string  `json:"uid"`
	Role        string  `json:"role"`
	CorporateID *string `json:"corporate_id,omitempty"`
	jwt.RegisteredClaims
}

type AuthService struct {
	db     *models.DB
	secret []byte
}

func NewAuthService(db *models.DB, secret []byte) *AuthService {
	return &AuthService{db: db, secret: secret}
}

// Login validates credentials and mints a signed token on success.
func (s *AuthService) Login(ctx context.Context, username, password string) (string, error) {
	user, err := s.db.GetUserByUsername(ctx, username)
	if errors.Is(err, models.ErrNotFound) {
		// Compare against a throwaway hash so a missing user costs the same as a
		// wrong password and the response time does not leak account existence.
		_ = bcrypt.CompareHashAndPassword(dummyHash, []byte(password))
		return "", ErrInvalidCredentials
	}
	if err != nil {
		return "", err
	}
	if bcrypt.CompareHashAndPassword([]byte(user.PasswordHash), []byte(password)) != nil {
		return "", ErrInvalidCredentials
	}
	return s.issue(user)
}

func (s *AuthService) issue(user models.User) (string, error) {
	now := time.Now()
	claims := Claims{
		UserID:      user.ID,
		Role:        user.Role,
		CorporateID: user.CorporateID,
		RegisteredClaims: jwt.RegisteredClaims{
			IssuedAt:  jwt.NewNumericDate(now),
			ExpiresAt: jwt.NewNumericDate(now.Add(tokenTTL)),
			Subject:   user.ID,
		},
	}
	return jwt.NewWithClaims(jwt.SigningMethodHS256, claims).SignedString(s.secret)
}

// ValidateToken parses and verifies a bearer token, rejecting anything that is
// not HS256-signed with our secret or is already expired.
func (s *AuthService) ValidateToken(token string) (*Claims, error) {
	claims := &Claims{}
	_, err := jwt.ParseWithClaims(token, claims, func(t *jwt.Token) (any, error) {
		if _, ok := t.Method.(*jwt.SigningMethodHMAC); !ok {
			return nil, errors.New("unexpected signing method")
		}
		return s.secret, nil
	}, jwt.WithValidMethods([]string{"HS256"}))
	if err != nil {
		return nil, err
	}
	// A token alone is not proof the caller still exists or keeps their role:
	// deleting a user (the only way to rotate access) must invalidate live
	// tokens immediately rather than waiting out the TTL. auth is skipped when
	// the service was built without a DB (unit tests validating tokens only).
	if s.db != nil {
		if err := s.confirmClaims(claims); err != nil {
			return nil, err
		}
	}
	return claims, nil
}

// confirmClaims rejects a token whose user is gone or whose role/corporate has
// changed since it was minted, so revocation happens on the next request.
func (s *AuthService) confirmClaims(claims *Claims) error {
	u, err := s.db.GetUser(context.Background(), claims.UserID)
	if err != nil {
		return err
	}
	if u.Role != claims.Role {
		return ErrInvalidCredentials
	}
	if !sameCorporate(u.CorporateID, claims.CorporateID) {
		return ErrInvalidCredentials
	}
	return nil
}

func sameCorporate(a, b *string) bool {
	if a == nil || b == nil {
		return a == nil && b == nil
	}
	return *a == *b
}

// HashPassword is shared with user creation and the superadmin seed.
func HashPassword(password string) (string, error) {
	b, err := bcrypt.GenerateFromPassword([]byte(password), bcrypt.DefaultCost)
	return string(b), err
}

// dummyHash is a real bcrypt hash used for constant-ish timing on unknown
// users so a missing account costs the same compare as a wrong password.
var dummyHash = func() []byte {
	b, _ := bcrypt.GenerateFromPassword([]byte("zentmonitor-timing-guard"), bcrypt.DefaultCost)
	return b
}()
