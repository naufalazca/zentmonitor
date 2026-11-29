package services

import (
	"context"
	"strings"

	"zentmonitor/models"
)

// OLTCredentialService handles OLT credential CRUD. Passwords are write-only:
// they go in, but the model hides them from JSON so responses never carry one.
type OLTCredentialService struct {
	db *models.DB
}

// OLTCredentialKindCDATA identifies the built-in C-DATA scraper. New kinds are
// added here as additional OLT scripts appear.
const OLTCredentialKindCDATA = "cdata"

var validOLTCredentialKinds = map[string]bool{
	OLTCredentialKindCDATA: true,
}

func NewOLTCredentialService(db *models.DB) *OLTCredentialService {
	return &OLTCredentialService{db: db}
}

func (s *OLTCredentialService) List(ctx context.Context) ([]models.OLTCredential, error) {
	return s.db.ListOLTCredentials(ctx)
}

func (s *OLTCredentialService) Get(ctx context.Context, id string) (models.OLTCredential, error) {
	return s.db.GetOLTCredential(ctx, id)
}

func (s *OLTCredentialService) Create(ctx context.Context, c models.OLTCredential) (models.OLTCredential, error) {
	if err := normalizeOLTCredential(&c); err != nil {
		return models.OLTCredential{}, err
	}
	if c.Password == "" {
		return models.OLTCredential{}, &ValidationError{"password required"}
	}
	return s.db.CreateOLTCredential(ctx, c)
}

// Update keeps the stored password when the request omits it, so the edit form
// can leave the field blank without wiping the credential.
func (s *OLTCredentialService) Update(ctx context.Context, c models.OLTCredential) (models.OLTCredential, error) {
	existing, err := s.db.GetOLTCredential(ctx, c.ID)
	if err != nil {
		return models.OLTCredential{}, err
	}
	if err := normalizeOLTCredential(&c); err != nil {
		return models.OLTCredential{}, err
	}
	if c.Password == "" {
		c.Password = existing.Password
	}
	return s.db.UpdateOLTCredential(ctx, c)
}

func (s *OLTCredentialService) Delete(ctx context.Context, id string) error {
	return s.db.DeleteOLTCredential(ctx, id)
}

func normalizeOLTCredential(c *models.OLTCredential) error {
	c.Name = strings.TrimSpace(c.Name)
	c.Host = strings.TrimSpace(c.Host)
	c.Username = strings.TrimSpace(c.Username)
	c.Kind = strings.TrimSpace(c.Kind)
	if c.Name == "" {
		return &ValidationError{"name required"}
	}
	if c.Kind == "" {
		c.Kind = OLTCredentialKindCDATA
	}
	if !validOLTCredentialKinds[c.Kind] {
		return &ValidationError{"kind tidak dikenal"}
	}
	if c.Host == "" {
		return &ValidationError{"host required"}
	}
	if c.Username == "" {
		return &ValidationError{"username required"}
	}
	if c.Port == 0 {
		c.Port = 1005
	}
	if c.Port < 1 || c.Port > 65535 {
		return &ValidationError{"port harus 1..65535"}
	}
	return nil
}
