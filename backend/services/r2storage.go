package services

import (
	"bytes"
	"context"
	"fmt"
	"io"
	"net/http"

	"github.com/aws/aws-sdk-go-v2/config"
	"github.com/aws/aws-sdk-go-v2/credentials"
	"github.com/aws/aws-sdk-go-v2/service/s3"
)

// R2Storage stores incident action photos in a Cloudflare R2 bucket over the
// S3 API. A zero-value (or partially configured) storage is disabled: every
// method is safe to call and Enabled() lets callers decide the UX.
type R2Storage struct {
	client *s3.Client
	bucket string
}

func NewR2Storage(accountID, bucket, accessKey, secretKey string) *R2Storage {
	if accountID == "" || bucket == "" || accessKey == "" || secretKey == "" {
		return &R2Storage{}
	}
	cfg, err := config.LoadDefaultConfig(context.Background(),
		config.WithRegion("auto"),
		config.WithCredentialsProvider(credentials.NewStaticCredentialsProvider(accessKey, secretKey, "")))
	if err != nil {
		return &R2Storage{}
	}
	endpoint := fmt.Sprintf("https://%s.r2.cloudflarestorage.com", accountID)
	client := s3.NewFromConfig(cfg, func(o *s3.Options) {
		o.BaseEndpoint = &endpoint
		o.UsePathStyle = true
		o.Region = "auto"
	})
	return &R2Storage{client: client, bucket: bucket}
}

// Enabled reports whether photo storage is configured. Nil-safe so handlers
// can guard without checking the field.
func (s *R2Storage) Enabled() bool { return s != nil && s.client != nil && s.bucket != "" }

// Put uploads one photo under key, overwriting any previous object.
func (s *R2Storage) Put(ctx context.Context, key string, data []byte, contentType string) error {
	_, err := s.client.PutObject(ctx, &s3.PutObjectInput{
		Bucket:      &s.bucket,
		Key:         &key,
		Body:        bytes.NewReader(data),
		ContentType: &contentType,
	})
	return err
}

// Get downloads the object at key. The content type falls back to a sniff of
// the data because R2 omits it for objects uploaded without one.
func (s *R2Storage) Get(ctx context.Context, key string) ([]byte, string, error) {
	out, err := s.client.GetObject(ctx, &s3.GetObjectInput{Bucket: &s.bucket, Key: &key})
	if err != nil {
		return nil, "", err
	}
	defer out.Body.Close()
	data, err := io.ReadAll(out.Body)
	if err != nil {
		return nil, "", err
	}
	contentType := ""
	if out.ContentType != nil {
		contentType = *out.ContentType
	}
	if contentType == "" {
		contentType = http.DetectContentType(data)
	}
	return data, contentType, nil
}

// Delete removes the object at key; deleting a missing key is not an error in
// S3, so callers need no existence check first.
func (s *R2Storage) Delete(ctx context.Context, key string) error {
	_, err := s.client.DeleteObject(ctx, &s3.DeleteObjectInput{Bucket: &s.bucket, Key: &key})
	return err
}
