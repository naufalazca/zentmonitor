package services

import (
	"context"
	"errors"

	"zentmonitor/models"
)

type UserService struct {
	db *models.DB
}

func NewUserService(db *models.DB) *UserService {
	return &UserService{db: db}
}

type CreateUserInput struct {
	Username    string
	Password    string
	Role        string
	CorporateID *string
}

var (
	ErrInvalidRole     = errors.New("role tidak valid")
	ErrClientNeedsCorp = errors.New("user client wajib punya corporate_id")
	ErrWeakPassword    = errors.New("password minimal 8 karakter")
	ErrMissingUsername = errors.New("username wajib diisi")
	// ErrLastSuperadmin blocks deleting the final superadmin account.
	ErrLastSuperadmin = errors.New("tidak bisa menghapus superadmin terakhir")
)

func (s *UserService) List(ctx context.Context) ([]models.User, error) {
	return s.db.ListUsers(ctx)
}

func (s *UserService) Create(ctx context.Context, in CreateUserInput) (models.User, error) {
	if in.Username == "" {
		return models.User{}, ErrMissingUsername
	}
	if len(in.Password) < 8 {
		return models.User{}, ErrWeakPassword
	}
	if !models.RoleValid(in.Role) {
		return models.User{}, ErrInvalidRole
	}
	corp := in.CorporateID
	if in.Role == models.RoleClient {
		if corp == nil || *corp == "" {
			return models.User{}, ErrClientNeedsCorp
		}
	} else {
		corp = nil
	}
	hash, err := HashPassword(in.Password)
	if err != nil {
		return models.User{}, err
	}
	return s.db.CreateUser(ctx, models.User{
		Username:     in.Username,
		PasswordHash: hash,
		Role:         in.Role,
		CorporateID:  corp,
	})
}

func (s *UserService) Delete(ctx context.Context, id string) error {
	user, err := s.db.GetUser(ctx, id)
	if err != nil {
		return err
	}
	// Refuse to remove the last superadmin: seeding only runs when the table is
	// empty, so losing every superadmin locks user/corporate management out.
	if user.Role == models.RoleSuperadmin {
		n, err := s.db.CountByRole(ctx, models.RoleSuperadmin)
		if err != nil {
			return err
		}
		if n <= 1 {
			return ErrLastSuperadmin
		}
	}
	return s.db.DeleteUser(ctx, id)
}

func (s *UserService) Corporates(ctx context.Context) ([]models.Corporate, error) {
	return s.db.ListCorporates(ctx)
}

func (s *UserService) CreateCorporate(ctx context.Context, name string) (models.Corporate, error) {
	if name == "" {
		return models.Corporate{}, ErrMissingUsername
	}
	return s.db.CreateCorporate(ctx, name)
}

func (s *UserService) UpdateCorporate(ctx context.Context, id, name string) (models.Corporate, error) {
	if name == "" {
		return models.Corporate{}, ErrMissingUsername
	}
	return s.db.UpdateCorporate(ctx, id, name)
}

func (s *UserService) DeleteCorporate(ctx context.Context, id string) error {
	return s.db.DeleteCorporate(ctx, id)
}

// SeedSuperadmin creates the first superadmin when no users exist yet. It is a
// no-op once any account exists, so an operator's later edits are never reset.
func (s *UserService) SeedSuperadmin(ctx context.Context, username, password string) (bool, error) {
	if username == "" || password == "" {
		return false, nil
	}
	n, err := s.db.CountUsers(ctx)
	if err != nil {
		return false, err
	}
	if n > 0 {
		return false, nil
	}
	hash, err := HashPassword(password)
	if err != nil {
		return false, err
	}
	_, err = s.db.CreateUser(ctx, models.User{
		Username:     username,
		PasswordHash: hash,
		Role:         models.RoleSuperadmin,
	})
	if err != nil {
		return false, err
	}
	return true, nil
}
