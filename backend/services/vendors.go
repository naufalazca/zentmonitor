package services

import (
	"context"
	"strings"

	"zentmonitor/models"
)

// VendorService handles vendor CRUD. Vendors are referenced by targets
// (device links) and incidents (SoF snapshots).
type VendorService struct {
	db *models.DB
}

func NewVendorService(db *models.DB) *VendorService {
	return &VendorService{db: db}
}

func (s *VendorService) List(ctx context.Context) ([]models.Vendor, error) {
	return s.db.ListVendors(ctx)
}

func (s *VendorService) Get(ctx context.Context, id string) (models.Vendor, error) {
	return s.db.GetVendor(ctx, id)
}

func (s *VendorService) Create(ctx context.Context, v models.Vendor) (models.Vendor, error) {
	v.Name = strings.TrimSpace(v.Name)
	if v.Name == "" {
		return models.Vendor{}, &ValidationError{"name required"}
	}
	return s.db.CreateVendor(ctx, v)
}

func (s *VendorService) Update(ctx context.Context, v models.Vendor) (models.Vendor, error) {
	v.Name = strings.TrimSpace(v.Name)
	if v.Name == "" {
		return models.Vendor{}, &ValidationError{"name required"}
	}
	return s.db.UpdateVendor(ctx, v)
}

func (s *VendorService) Delete(ctx context.Context, id string) error {
	return s.db.DeleteVendor(ctx, id)
}
