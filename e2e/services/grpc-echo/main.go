package main

import (
	"context"
	"fmt"
	"io"
	"log"
	"net"
	"os"
	"strings"

	"google.golang.org/grpc"
	"google.golang.org/grpc/reflection"
	"google.golang.org/protobuf/proto"
	"google.golang.org/protobuf/reflect/protodesc"
	"google.golang.org/protobuf/reflect/protoreflect"
	"google.golang.org/protobuf/reflect/protoregistry"
	"google.golang.org/protobuf/types/descriptorpb"
	"google.golang.org/protobuf/types/dynamicpb"
)

type echoServer interface {
	Echo(context.Context, *dynamicpb.Message) (*dynamicpb.Message, error)
	ServerStream(*dynamicpb.Message, grpc.ServerStream) error
	ClientStream(grpc.ServerStream) error
	BidiStream(grpc.ServerStream) error
}

type echoServiceImpl struct {
	reqDesc   protoreflect.MessageDescriptor
	replyDesc protoreflect.MessageDescriptor
}

func (s *echoServiceImpl) makeReply(text string, seq int32) *dynamicpb.Message {
	msg := dynamicpb.NewMessage(s.replyDesc)
	msg.Set(s.replyDesc.Fields().ByName("reply"), protoreflect.ValueOfString(text))
	msg.Set(s.replyDesc.Fields().ByName("sequence"), protoreflect.ValueOfInt32(seq))
	return msg
}

func (s *echoServiceImpl) readReq(msg *dynamicpb.Message) (string, int32) {
	m := msg.Get(s.reqDesc.Fields().ByName("message")).String()
	c := int32(msg.Get(s.reqDesc.Fields().ByName("count")).Int())
	return m, c
}

func (s *echoServiceImpl) Echo(_ context.Context, req *dynamicpb.Message) (*dynamicpb.Message, error) {
	m, c := s.readReq(req)
	if c == 0 {
		c = 1
	}
	return s.makeReply("docker-grpc-unary: "+m, c), nil
}

func (s *echoServiceImpl) ServerStream(req *dynamicpb.Message, stream grpc.ServerStream) error {
	m, c := s.readReq(req)
	if c <= 0 || c > 10 {
		c = 3
	}
	for i := int32(1); i <= c; i++ {
		if err := stream.SendMsg(s.makeReply(fmt.Sprintf("%s #%d", m, i), i)); err != nil {
			return err
		}
	}
	return nil
}

func (s *echoServiceImpl) ClientStream(stream grpc.ServerStream) error {
	var collected []string
	var total int32
	for {
		req := dynamicpb.NewMessage(s.reqDesc)
		err := stream.RecvMsg(req)
		if err == io.EOF {
			return stream.SendMsg(s.makeReply("aggregated: "+strings.Join(collected, ","), total))
		}
		if err != nil {
			return err
		}
		m, _ := s.readReq(req)
		collected = append(collected, m)
		total++
	}
}

func (s *echoServiceImpl) BidiStream(stream grpc.ServerStream) error {
	var seq int32
	for {
		req := dynamicpb.NewMessage(s.reqDesc)
		err := stream.RecvMsg(req)
		if err == io.EOF {
			return nil
		}
		if err != nil {
			return err
		}
		seq++
		m, _ := s.readReq(req)
		if err := stream.SendMsg(s.makeReply("bidi-echo: "+m, seq)); err != nil {
			return err
		}
	}
}

func registerDynamicSchema() (protoreflect.MessageDescriptor, protoreflect.MessageDescriptor, error) {
	fdp := &descriptorpb.FileDescriptorProto{
		Syntax:  proto.String("proto3"),
		Name:    proto.String("echo.proto"),
		Package: proto.String("kestrel.e2e"),
		MessageType: []*descriptorpb.DescriptorProto{
			{
				Name: proto.String("EchoRequest"),
				Field: []*descriptorpb.FieldDescriptorProto{
					{
						Name:     proto.String("message"),
						Number:   proto.Int32(1),
						Label:    descriptorpb.FieldDescriptorProto_LABEL_OPTIONAL.Enum(),
						Type:     descriptorpb.FieldDescriptorProto_TYPE_STRING.Enum(),
						JsonName: proto.String("message"),
					},
					{
						Name:     proto.String("count"),
						Number:   proto.Int32(2),
						Label:    descriptorpb.FieldDescriptorProto_LABEL_OPTIONAL.Enum(),
						Type:     descriptorpb.FieldDescriptorProto_TYPE_INT32.Enum(),
						JsonName: proto.String("count"),
					},
				},
			},
			{
				Name: proto.String("EchoReply"),
				Field: []*descriptorpb.FieldDescriptorProto{
					{
						Name:     proto.String("reply"),
						Number:   proto.Int32(1),
						Label:    descriptorpb.FieldDescriptorProto_LABEL_OPTIONAL.Enum(),
						Type:     descriptorpb.FieldDescriptorProto_TYPE_STRING.Enum(),
						JsonName: proto.String("reply"),
					},
					{
						Name:     proto.String("sequence"),
						Number:   proto.Int32(2),
						Label:    descriptorpb.FieldDescriptorProto_LABEL_OPTIONAL.Enum(),
						Type:     descriptorpb.FieldDescriptorProto_TYPE_INT32.Enum(),
						JsonName: proto.String("sequence"),
					},
				},
			},
		},
		Service: []*descriptorpb.ServiceDescriptorProto{
			{
				Name: proto.String("EchoService"),
				Method: []*descriptorpb.MethodDescriptorProto{
					{
						Name:       proto.String("Echo"),
						InputType:  proto.String(".kestrel.e2e.EchoRequest"),
						OutputType: proto.String(".kestrel.e2e.EchoReply"),
					},
					{
						Name:            proto.String("ServerStream"),
						InputType:       proto.String(".kestrel.e2e.EchoRequest"),
						OutputType:      proto.String(".kestrel.e2e.EchoReply"),
						ServerStreaming: proto.Bool(true),
					},
					{
						Name:            proto.String("ClientStream"),
						InputType:       proto.String(".kestrel.e2e.EchoRequest"),
						OutputType:      proto.String(".kestrel.e2e.EchoReply"),
						ClientStreaming: proto.Bool(true),
					},
					{
						Name:            proto.String("BidiStream"),
						InputType:       proto.String(".kestrel.e2e.EchoRequest"),
						OutputType:      proto.String(".kestrel.e2e.EchoReply"),
						ClientStreaming: proto.Bool(true),
						ServerStreaming: proto.Bool(true),
					},
				},
			},
		},
	}

	fd, err := protodesc.NewFile(fdp, protoregistry.GlobalFiles)
	if err != nil {
		return nil, nil, err
	}
	if err := protoregistry.GlobalFiles.RegisterFile(fd); err != nil {
		return nil, nil, err
	}
	return fd.Messages().ByName("EchoRequest"), fd.Messages().ByName("EchoReply"), nil
}

func main() {
	reqDesc, replyDesc, err := registerDynamicSchema()
	if err != nil {
		log.Fatalf("register schema: %v", err)
	}

	impl := &echoServiceImpl{reqDesc: reqDesc, replyDesc: replyDesc}

	svcDesc := grpc.ServiceDesc{
		ServiceName: "kestrel.e2e.EchoService",
		HandlerType: (*echoServer)(nil),
		Methods: []grpc.MethodDesc{
			{
				MethodName: "Echo",
				Handler: func(srv any, ctx context.Context, dec func(any) error, interceptor grpc.UnaryServerInterceptor) (any, error) {
					in := dynamicpb.NewMessage(reqDesc)
					if err := dec(in); err != nil {
						return nil, err
					}
					if interceptor == nil {
						return srv.(echoServer).Echo(ctx, in)
					}
					info := &grpc.UnaryServerInfo{Server: srv, FullMethod: "/kestrel.e2e.EchoService/Echo"}
					return interceptor(ctx, in, info, func(ctx context.Context, req any) (any, error) {
						return srv.(echoServer).Echo(ctx, req.(*dynamicpb.Message))
					})
				},
			},
		},
		Streams: []grpc.StreamDesc{
			{
				StreamName:    "ServerStream",
				ServerStreams: true,
				Handler: func(srv any, stream grpc.ServerStream) error {
					in := dynamicpb.NewMessage(reqDesc)
					if err := stream.RecvMsg(in); err != nil {
						return err
					}
					return srv.(echoServer).ServerStream(in, stream)
				},
			},
			{
				StreamName:    "ClientStream",
				ClientStreams: true,
				Handler: func(srv any, stream grpc.ServerStream) error {
					return srv.(echoServer).ClientStream(stream)
				},
			},
			{
				StreamName:    "BidiStream",
				ClientStreams: true,
				ServerStreams: true,
				Handler: func(srv any, stream grpc.ServerStream) error {
					return srv.(echoServer).BidiStream(stream)
				},
			},
		},
		Metadata: "echo.proto",
	}

	port := os.Getenv("PORT")
	if port == "" {
		port = "19090"
	}
	lis, err := net.Listen("tcp", ":"+port)
	if err != nil {
		log.Fatalf("listen: %v", err)
	}

	server := grpc.NewServer()
	server.RegisterService(&svcDesc, impl)
	reflection.Register(server)

	log.Printf("kestrel-e2e-grpc (Reflection v1+v1alpha + 4 streaming modes) listening on :%s", port)
	if err := server.Serve(lis); err != nil {
		log.Fatal(err)
	}
}
